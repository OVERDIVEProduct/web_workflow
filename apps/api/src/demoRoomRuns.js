import { projectYjsGraph } from '../../../packages/shared/src/yjsDurability.js';
import { sensitiveKey, sensitiveHeader, hasDiscordWebhook } from '../../../packages/shared/src/boardTransferUrl.js';
import { validateGraph } from '../../worker/src/engine.js';
import { checkWebhook, digest, readWebhookEvent, webhookCredential } from './boardModules/webhookInput.js';
import { forbidden, newToken, rejectDemo } from './demoRoomMembers.js';

const maxResultBytes = 8_000_000;
const maxRoomBytes = 16_000_000;
const maxSharedBytes = 64_000_000;

// Treat both configuration and returned data as private if either contains a
// credential. Do not attempt to guess which part a collaborator meant to share.
function isPrivate(value, depth = 0) {
  if (depth > 64) return true;
  if (typeof value === 'string') return hasDiscordWebhook(value) ||
    /\bBearer\s+\S+|\b(?:sk|pk|ghp|gho|ghu|ghs|ghr|github_pat|xox[baprs])[-_][-A-Za-z0-9_]{12,}\b/i.test(value) ||
    /https?:\/\/[^/\s?#]+@|[?&](?:[^&=]*(?:secret|token|password|api[-_]?key|credential))=/i.test(value);
  if (!value || typeof value !== 'object') return false;
  if ('value' in value && [value.name, value.key].some(name =>
    typeof name === 'string' && (sensitiveHeader.test(name.trim()) || sensitiveKey.test(name.trim())))) return true;
  return Object.entries(value).some(([key, child]) =>
    sensitiveKey.test(key) || sensitiveHeader.test(key) || hasDiscordWebhook(key) || isPrivate(child, depth + 1));
}
export function checkDemoGraph(graph) {
  if (graph.nodes.length > 30 || graph.edges.length > 60) rejectDemo(400, 'DEMO_GRAPH_LIMIT');
}
export function checkSharing(body) {
  if (body.privateInputs != null || body.graph.nodes.some(node => node.type === 'discord') ||
      isPrivate(body.graph) || isPrivate(body.triggerData))
    rejectDemo(400, 'DEMO_PRIVATE_RESULT');
}

// Keep only explicitly shared completed runs. Both the oldest run in a room
// and the oldest run across rooms are evicted when their byte budget is full.
export function createSharedResults() {
  const ordered = new Set();
  let bytes = 0;
  function discard(item) {
    ordered.delete(item);
    item.room.results.delete(item.summary.id);
    item.room.resultBytes -= item.bytes;
    bytes -= item.bytes;
  }
  function clear(room) {
    for (const item of room.results.values()) discard(item);
  }
  function publish(room, run, executorName) {
    if (room.expired || Date.now() >= room.expiresAt || isPrivate(run)) return false;
    const encoded = JSON.stringify(run);
    const size = Buffer.byteLength(encoded);
    if (size > maxResultBytes) return false;
    const summary = { id: run.id, status: run.status, createdAt: run.startedAt,
      finishedAt: run.finishedAt, executorName, nodeCount: run.nodeRuns.length };
    while (room.results.size >= 8 || room.resultBytes + size > maxRoomBytes)
      discard(room.results.values().next().value);
    while (bytes + size > maxSharedBytes) discard(ordered.values().next().value);
    const item = { room, summary, encoded, bytes: size };
    room.results.set(run.id, item);
    ordered.add(item);
    bytes += size;
    room.resultBytes += size;
    return true;
  }
  function read(room, member, runId) {
    if (member.role === 'viewer' && !room.permissions.allowViewerResults) forbidden();
    const runs = [...room.results.values()].reverse().map(item => item.summary);
    if (runId === undefined) return { runs };
    const item = room.results.get(runId);
    if (!item) rejectDemo(404, 'DEMO_RESULT_NOT_FOUND');
    return { runs, run: JSON.parse(item.encoded) };
  }
  return { publish, read, clear };
}

function currentWorkflow(room, triggerId) {
  const current = projectYjsGraph(room.doc);
  const nodes = current.nodes.filter(node => node.type !== 'stickyNote');
  const ids = new Set(nodes.map(node => node.id));
  const graph = { nodes, edges: current.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)), groups: [] };
  checkDemoGraph(graph);
  const trigger = nodes.find(node => node.type === 'webhookTrigger' && node.id === triggerId);
  if (!trigger || nodes.some(node => ['httpRequest', 'discord', 'scheduleTrigger'].includes(node.type)) ||
    validateGraph(graph, triggerId).length || isPrivate(graph)) rejectDemo(400, 'DEMO_WEBHOOK_INVALID');
  return { method: trigger.data.config.method, graph };
}

export function webhookTriggerChanged(room, transaction) {
  const hook = room.hook;
  if (!hook) return false;
  // Deletion and undo can arrive together after reconnect. Bind the activation
  // to the original Y.Map so restoring the same id cannot restore the secret.
  if (room.doc.getMap('nodes').get(hook.triggerId) !== hook.record) return true;
  if (!transaction.changed.get(hook.record)?.has('base')) return false;
  const trigger = projectYjsGraph(room.doc).nodes.find(node => node.id === hook.triggerId);
  return trigger?.type !== 'webhookTrigger' || trigger.data.config?.method !== hook.method;
}

export function manageWebhook(room, member, body) {
  if (member.role !== 'owner') forbidden();
  let secret;
  if (body.action === 'disable') room.hook = undefined;
  else if (body.action === 'create' || body.action === 'rotate') {
    const triggerId = body.triggerId ?? room.hook?.triggerId;
    const { method } = currentWorkflow(room, triggerId);
    secret = newToken();
    const record = room.doc.getMap('nodes').get(triggerId);
    room.hook = { triggerId, record, method, path: room.id, tokenHash: digest(secret) };
  } else if (body.action !== 'state') rejectDemo();
  return {
    enabled: Boolean(room.hook), expiresAt: room.expiresAt,
    ...(room.hook && { path: '/api/demo/hooks/' + room.id, triggerId: room.hook.triggerId, method: room.hook.method }),
    ...(secret && { secret }),
  };
}
export async function admitWebhook(room, req, url) {
  const hook = room.hook;
  checkWebhook(hook, room.id, webhookCredential(req.headers), req.method);
  const event = await readWebhookEvent(req, url);
  // Restrict the event to payload, query and ordinary content metadata. Never
  // forward transport, authorization, or custom headers to a shared result.
  event.headers = req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {};
  if (room.expired || room.expiresAt <= Date.now() || room.hook !== hook) rejectDemo(404, 'WEBHOOK_DISABLED');
  if (isPrivate(event)) rejectDemo(400, 'DEMO_PRIVATE_RESULT');
  const { graph, method } = currentWorkflow(room, hook.triggerId);
  if (hook.method !== method) rejectDemo(409, 'DEMO_WEBHOOK_INVALID');
  return { body: { graph, triggerId: hook.triggerId }, hook, event };
}
