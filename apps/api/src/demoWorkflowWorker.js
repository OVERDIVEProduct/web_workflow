import { parentPort, workerData } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { runNodeStep, runWorkflow } from '../../worker/src/engine.js';

const { graph, step, triggerId, targetNodeId, triggerData, sample, inputItems, progress } = workerData;
const maxResultBytes = 8_000_000;
const send = message => parentPort.postMessage(message);
const bytes = data => Buffer.byteLength(JSON.stringify(data));
const pending = new Map();
const errors = new Map();
let activeNodeId = step ? graph.nodes[0].id : undefined;

// The scheduler executes one node at a time. The API validates the resolved
// request for that node before attaching a key and performing any network I/O.
parentPort.on('message', ({ id, result, code }) => {
  const call = pending.get(id);
  if (code) call?.reject(Error(code));
  else call?.resolve(result);
});
async function request(signal, message) {
  const nodeId = activeNodeId;
  const id = randomUUID();
  const abort = () => send({ kind: 'abort', id });
  signal.throwIfAborted();
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send({ ...message, nodeId, id });
    });
  } catch (error) {
    errors.set(nodeId, error.message);
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    pending.delete(id);
  }
}

const options = {
  triggerId, targetNodeId, triggerData,
  timeoutMs: 14_000,
  usePinnedData: !sample,
  // This flag bypasses the formal allow-list only for this transport.
  // The worker cannot perform a default fetch or use a saved connection.
  allowAnyHost: true,
  async fetchImpl(url, { signal, method, headers }) {
    const response = await request(signal, { kind: 'http', url: url.href, method, headers });
    return new Response(response.content || null, { status: response.status, headers: { 'content-type': response.type } });
  },
  sendDiscord: {
    sendBatch: (messages, signal) => request(signal, { kind: 'discord', messages }),
  },
  immutableEventNodes: true,
  onEvent(run) {
    activeNodeId = run.nodeRuns.at(-1)?.nodeId;
    if (progress) {
      const { id, workflowId, status, startedAt, finishedAt } = run;
      const nodeRuns = run.nodeRuns.map(({ id, nodeId, nodeType, status, durationMs }) =>
        ({ id, nodeId, nodeType, status, durationMs }));
      send({ kind: 'progress', run: { id, workflowId, status, startedAt, finishedAt, nodeRuns } });
    }
    const last = run.nodeRuns.at(-1);
    if (last && run.status === 'running') {
      const estimated = total + bytes(last);
      if (estimated > maxResultBytes) throw Error('DEMO_SIZE');
      if (run.nodeRuns.length > 100) throw Error('DEMO_LIMIT');
      if (last.status !== 'running') total = estimated;
    }
  },
};

let total = bytes(graph);
async function execute() {
  // Use opaque placeholders only while invoking the existing Discord node.
  // A full run snapshot always retains the caller's unmodified configuration.
  const original = new Map();
  for (const node of graph.nodes.filter(node => node.type === 'discord')) {
    original.set(node.id, node.data.config);
    node.data.config = { ...node.data.config, connectionId: randomUUID() };
  }
  const run = step ? await runNodeStep(graph.nodes[0], inputItems, options) : await runWorkflow(graph, options);
  for (const node of run.snapshot?.nodes ?? []) {
    if (original.has(node.id)) node.data.config = original.get(node.id);
  }
  for (const entry of step ? [run] : run.nodeRuns) {
    if (entry.status !== 'failed') continue;
    let code = errors.get(entry.nodeId);
    if (!code && entry.nodeType === 'httpRequest') {
      if (/URL|non-public|HTTP redirect/.test(entry.error)) code = 'DEMO_HTTP_URL';
      else if (/timed out/.test(entry.error)) code = 'DEMO_HTTP_NETWORK';
      else if (/not valid JSON/.test(entry.error)) code = 'DEMO_HTTP_RESPONSE';
    }
    if (code) {
      entry.errorCode = entry.error = code;
      run.errorCode = run.error = code;
    }
  }
  if (sample) run.sample = true;
  if ((run.error === 'DEMO_SIZE' && run.errorCode === 'RUN_FAILED') || bytes(run) > maxResultBytes) throw Error('DEMO_SIZE');
  if (run.error === 'DEMO_LIMIT' && run.errorCode === 'RUN_FAILED') throw Error('DEMO_LIMIT');
  send({ kind: 'result', run });
}

execute().catch(error => send({ kind: 'error',
  code: ['DEMO_SIZE', 'DEMO_LIMIT'].includes(error.message) ? error.message : 'DEMO_INVALID' }));
