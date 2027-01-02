import { Worker } from 'node:worker_threads';
import { planExecutionTarget, validateGraph } from '../../worker/src/engine.js';
import { demoStationRequest } from '../../../packages/shared/src/demoSample.js';
import { checkDiscordUrl, checkHttp, createDemoHttp, DemoExecutionError, demoError, sendDemoDiscord } from './demoNetwork.js';

const allowed = new Set(['manualTrigger', 'webhookTrigger', 'httpRequest', 'discord', 'filter', 'if',
  'output', 'set', 'sort', 'limit', 'splitOut', 'stickyNote']);
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const maxTime = 15_000;
const combinedSignal = (signal, ms) => AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]);

export function testDemoDiscord(url, options = {}) {
  return sendDemoDiscord(url, { ...options, signal: combinedSignal(options.signal, 8_000) });
}

// Only trim the repeated snapshots of the initial ranking. A custom workflow
// might rely on any field from the very same public endpoint.
function isStationRanking(nodes, edges) {
  const kinds = ['manualTrigger', 'httpRequest', 'filter', 'sort', 'limit', 'output'];
  const ordered = kinds.map(type => nodes.find(node => node.type === type));
  if (nodes.filter(node => node.type !== 'stickyNote').length !== kinds.length ||
      ordered.some(node => !node) || edges.length !== kinds.length - 1 ||
      !ordered.slice(1).every((node, index) => edges.some(edge =>
        edge.source === ordered[index].id && edge.target === node.id && (edge.sourceHandle ?? 'main') === 'main'))) return false;
  const { conditions } = ordered[2].data.config ?? {};
  const condition = conditions?.[0];
  const fields = ordered[3].data.config?.fields;
  const limit = ordered[4].data.config;
  return !ordered[1].data.config?.keepResponseAsOneItem &&
    conditions?.length === 1 && condition?.operator === 'gt' && condition.left?.kind === 'path' &&
    condition.left.segments?.length === 1 && condition.left.segments[0] === 'available_rent_bikes' &&
    condition.right?.kind === 'literal' && condition.right.value === 5 &&
    fields?.length === 1 && fields[0]?.field === 'available_rent_bikes' && fields[0].direction === 'desc' &&
    limit?.count === 10 && limit.position === 'first';
}

function prepare(body, { step = false, triggerData, workflowId = 'demo' }) {
  const graph = step ? { nodes: [body.node], edges: [] } : body.graph;
  const { nodes, edges } = graph;
  const { triggerId, targetNodeId, privateInputs = {} } = body;
  const automatic = triggerData !== undefined;
  const sample = body.sample === true;
  if (!Array.isArray(nodes) || !Array.isArray(edges) || !isObject(privateInputs) ||
      (step && !Array.isArray(body.inputItems))) throw demoError();
  if (nodes.length > 30 || edges.length > 60) throw demoError('DEMO_GRAPH_LIMIT');
  for (const node of nodes) {
    if (typeof node?.id !== 'string' || !node.id || node.id.length > 128 || !isObject(node.data)) throw demoError();
    if (!allowed.has(node.type) || (step && node.type === 'stickyNote')) throw demoError('DEMO_NODE');
  }
  const trigger = step ? body.node : nodes.find(node => node.id === triggerId);
  if (!step && (!trigger || validateGraph(graph, triggerId).length ||
      (targetNodeId !== undefined && !nodes.some(node => node.id === targetNodeId)))) throw demoError();
  if (automatic && (step || sample || trigger.type !== 'webhookTrigger' || Object.keys(privateInputs).length ||
      nodes.some(node => node.type === 'httpRequest' || node.type === 'discord'))) throw demoError('DEMO_WEBHOOK');
  if (!automatic && trigger.type === 'webhookTrigger') {
    const { method } = trigger.data.config;
    const payload = body.triggerData ?? {};
    if (!isObject(payload)) throw demoError();
    triggerData = { method, body: method === 'GET' ? null : payload, query: method === 'GET' ? payload : {},
      headers: {}, receivedAt: new Date().toISOString() };
  }

  const scope = targetNodeId && !step ? planExecutionTarget(graph, triggerId, targetNodeId) : null;
  const selected = nodes.filter(node => !scope || scope.has(node.id));
  const http = selected.filter(node => node.type === 'httpRequest');
  const discord = selected.filter(node => node.type === 'discord');
  const inputs = new Map(Object.entries(privateInputs));
  const stationId = demoStationRequest(selected)?.id;
  if (sample && (!stationId || inputs.size)) throw demoError();
  for (const node of http) checkHttp(node, inputs.get(node.id));
  if (discord.length > 1) throw demoError('DEMO_DISCORD_LIMIT');
  for (const node of discord) {
    const config = node.data.config ?? {};
    if (body.confirmWrites !== true) throw demoError('DEMO_CONFIRM');
    if (config.connectionId || config.memberIds?.length || config.combine === false ||
        (config.mentionMode ?? 'none') !== 'none') throw demoError('DEMO_DISCORD_LIMIT');
    checkDiscordUrl(inputs.get(node.id)?.url);
    // A join executes once per incoming route. Reject ambiguous delivery
    // before the first real message instead of reporting a partial send.
    let upstream = node.id;
    while (upstream) {
      const incoming = edges.filter(edge => edge.target === upstream);
      if (incoming.length > 1) throw demoError('DEMO_DISCORD_LIMIT');
      upstream = incoming[0]?.source;
    }
  }
  // Personal credentials are held by the request broker only. Do not include
  // arbitrary request fields (room tokens, keys, etc.) in a graph or snapshot.
  const work = { step, sample, triggerId, targetNodeId, triggerData,
    graph: { id: workflowId, nodes, edges, groups: graph.groups ?? [] }, inputItems: step ? body.inputItems : [] };
  const compact = !step && stationId && isStationRanking(nodes, edges);
  return { work, inputs, compact, stationId, http, discord };
}

function createBroker({ inputs, compact, stationId, work, http, discord }, { request, signal, ip }) {
  const get = createDemoHttp({ request, sample: work.sample, compact, stationId });
  let batchStarted = false;
  return async (message, requestSignal) => {
    signal.throwIfAborted();
    const input = inputs.get(message.nodeId);
    if (message.kind === 'http' && http.some(node => node.id === message.nodeId)) {
      return get(message, input, requestSignal);
    }
    if (message.kind === 'discord' && discord[0]?.id === message.nodeId && !batchStarted && Array.isArray(message.messages)) {
      batchStarted = true;
      return sendDemoDiscord(input.url, { request, signal: requestSignal, ip }, message.messages);
    }
    throw demoError('DEMO_LIMIT', 429);
  };
}

// Preview graphs are anonymous input. Limit CPU time and heap per run, and
// keep network requests here so termination also cancels any in-flight I/O.
export async function executeDemo(body, options = {}) {
  const signal = combinedSignal(options.signal, maxTime);
  let prepared;
  try { prepared = prepare(body, options); }
  catch (error) { throw error instanceof DemoExecutionError ? error : demoError(); }
  if (signal.aborted) throw demoError('DEMO_LIMIT', 429);
  const broker = createBroker(prepared, { ...options, signal });
  const thread = new Worker(new URL('./demoWorkflowWorker.js', import.meta.url), {
    workerData: { ...prepared.work, progress: Boolean(options.onEvent) },
    env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
  });
  const active = new Map();
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(demoError('DEMO_LIMIT', 429));
      signal.addEventListener('abort', abort, { once: true });
      thread.once('error', error => reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? demoError('DEMO_SIZE', 413) : demoError()));
      thread.once('exit', () => reject(demoError()));
      thread.on('message', async message => {
        switch (message.kind) {
          case 'result': return resolve(message.run);
          case 'error': return reject(demoError(message.code, message.code === 'DEMO_SIZE' ? 413 : 400));
          case 'progress':
            try { return await options.onEvent?.(message.run); }
            catch { return reject(demoError()); }
          case 'abort': return active.get(message.id)?.abort();
        }
        const controller = new AbortController();
        active.set(message.id, controller);
        try {
          const result = await broker(message, AbortSignal.any([signal, controller.signal, AbortSignal.timeout(10_000)]));
          thread.postMessage({ id: message.id, result });
        } catch (error) {
          thread.postMessage({ id: message.id, code: error instanceof DemoExecutionError ? error.code : 'DEMO_HTTP_NETWORK' });
        } finally {
          active.delete(message.id);
        }
      });
    });
  } finally {
    signal.removeEventListener('abort', abort);
    for (const controller of active.values()) controller.abort();
    await thread.terminate();
  }
}
