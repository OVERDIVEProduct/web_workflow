import { diagnostic, diagnosticsEnabled } from "./diagnostics/log.js";
// Process-local, bounded execution results. Each record owns its identity, scope,
// controller and lifecycle; only completed records may be evicted.
export const terminalRun = status => ['success', 'failed', 'cancelled'].includes(status);
export const validExecutionSession = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const sameOwner = (a,b) => a && b && a.kind === b.kind && a.id === b.id && a.boardId === b.boardId;
const sizeOf = value => Buffer.byteLength(JSON.stringify(value));
const configuredBytes = (value, fallback, minimum, maximum) => {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) throw Error('Invalid execution result capacity setting.');
  return number;
};
export function boardRunCapacity(env = process.env) {
  const maxRunBytes = configuredBytes(env.BOARD_RUN_MAX_BYTES, 32_000_000, 1_000_000, 32_000_000);
  const maxBytes = configuredBytes(env.BOARD_RUN_TOTAL_BYTES, 128_000_000, maxRunBytes, 256_000_000);
  return { maxRunBytes, maxBytes };
}
function summarizeBoardRun(entry) {
  const run = entry.value;
  const nodes = new Map();
  for (const item of run.nodeRuns ?? []) {
    if (typeof item.nodeId !== 'string') continue;
    const old = nodes.get(item.nodeId) ?? { nodeId: item.nodeId, status: item.status, executions: 0, outputCounts: {} };
    old.status = item.status;
    old.executions++;
    for (const [port, items] of Object.entries(item.outputItemsByPort ?? {})) {
      if (Array.isArray(items)) old.outputCounts[port] = (old.outputCounts[port] ?? 0) + items.length;
    }
    if (nodes.size < 256 || nodes.has(item.nodeId)) nodes.set(item.nodeId, old);
  }
  return { id: run.id, status: run.status, executorName: entry.executorName || '協作者',
    cancelledByName: entry.cancelledByName, createdAt: run.createdAt, startedAt: run.startedAt, finishedAt: run.finishedAt,
    targetNodeId: run.targetNodeId, snapshotVersion: run.snapshotVersion,
    nodes: [...nodes.values()],
    edges: (run.snapshot?.edges ?? []).slice(0, 256).map(edge => ({ id: edge.id, source: edge.source, target: edge.target, sourceHandle: edge.sourceHandle })) };
}
export class RunStore {
  constructor({ ttlMs = 30 * 60_000, maxRuns = 64, maxBytes = 128_000_000, maxRunBytes = 32_000_000, maxActive = 8, now = Date.now, active = new Map() } = {}) {
    Object.assign(this, { ttlMs, maxRuns, maxBytes, maxRunBytes, maxActive, now, active });
    this.records = new Map();
    this.bytes = 0;
    this.listeners = new Set();
    this.immutableNodeSizes = new WeakMap();
    this.immutableInputSizes = new WeakMap();
    this.immutableGraphSizes = new WeakMap();
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  notify(id, entry) {
    for (const listener of this.listeners) {
      try { listener({ id, boardId: entry.owner.boardId, owner: entry.owner }); }
      catch { diagnostic("run.notification_error", {runId:id}, "warn"); }
    }
  }
  owns(id, owner) { return Boolean(sameOwner(this.records.get(id)?.owner, owner)); }
  remove(id) { const entry = this.records.get(id); if (!entry || this.active.has(id)) return false; this.bytes -= entry.bytes; this.records.delete(id); this.notify(id, entry); return true; }
  prune() {
    for (const [id, e] of this.records) if (e.completedAt !== null && this.now() - e.completedAt >= this.ttlMs) this.remove(id);
  }
  // Reserve metadata space even for queued runs so a compact terminal error
  // fits the aggregate byte budget if a result grows too large.
  charge(bytes) { return Math.max(bytes, Math.min(1024, this.maxRunBytes)); }
  makeRoom(extraBytes = 0, extraRuns = 0, except) {
    this.prune();
    if (this.records.size + extraRuns <= this.maxRuns && this.bytes + extraBytes <= this.maxBytes) return true;
    for (const [id, e] of [...this.records].sort((a,b) => (a[1].completedAt ?? Infinity) - (b[1].completedAt ?? Infinity))) {
      if (this.records.size + extraRuns <= this.maxRuns && this.bytes + extraBytes <= this.maxBytes) break;
      if (id !== except && e.completedAt !== null) this.remove(id);
    }
    return this.records.size + extraRuns <= this.maxRuns && this.bytes + extraBytes <= this.maxBytes;
  }
  reserveStep(id, controller) {
    if (this.active.size >= this.maxActive) return false;
    this.active.set(id, controller); return true;
  }
  begin({ id, owner, workflowId, targetNodeId, snapshotVersion, controller, executorName }) {
    if (!owner || this.records.has(id) || this.active.size >= this.maxActive) return false;
    const value = { id, workflowId, targetNodeId, snapshotVersion, status: 'queued', nodeRuns: [], createdAt: new Date(this.now()).toISOString() };
    const bytes = this.charge(sizeOf(value));
    if (bytes > this.maxRunBytes || !this.makeRoom(bytes, 1)) return false;
    const entry = { owner: { ...owner }, executorName: typeof executorName === 'string' ? executorName.trim().slice(0, 40) : '', workflowId, value, bytes, completedAt: null, revision: 0 };
    entry.summary = summarizeBoardRun(entry);
    this.records.set(id, entry);
    this.bytes += bytes; this.active.set(id, controller);
    this.notify(id, entry);
    diagnostic("run.queued", {runId:id,boardId:owner.boardId}); return true;
  }
  get(id, owner) { this.prune(); const e = this.records.get(id); return sameOwner(e?.owner, owner) ? structuredClone(e.value) : undefined; }
  // Board-scoped access is only called after the HTTP handler checks current ACL.
  getBoardRun(id, boardId, principal, knownRevision) {
    this.prune();
    const entry = this.records.get(id);
    if (!entry || entry.owner.boardId !== boardId) return undefined;
    if (knownRevision === String(entry.revision)) return { id, unchanged: true, revision: entry.revision };
    // The execution snapshot includes raw node configuration (including request credentials).
    // Peers need results, not the executor's configuration or reusable execution cache.
    const { snapshot, ...peerFields } = entry.value;
    const isExecutor = sameOwner(entry.owner, principal);
    const result = structuredClone(isExecutor ? entry.value : peerFields);
    if (!isExecutor && snapshot?.nodes?.length && result.nodeRuns?.length) {
      // Share only the execution-time label, once per executed node, even for repeated inputs.
      const executed = new Set(result.nodeRuns.map(item => item.nodeId));
      result.nodeLabels = Object.fromEntries(snapshot.nodes
        .filter(node => executed.has(node.id) && typeof node.data?.label === 'string')
        .map(node => [node.id, node.data.label]));
    }
    return { ...result, revision: entry.revision, executorName: entry.executorName || '協作者', cancelledByName: entry.cancelledByName };
  }
  cancelBoardRun(id, boardId, actorName) {
    this.prune();
    const entry = this.records.get(id);
    if (!entry || entry.owner.boardId !== boardId) return undefined;
    if (terminalRun(entry.value.status)) return { cancelling: false, status: entry.value.status };
    const controller = this.active.get(id);
    if (!controller || controller.signal.aborted) return { cancelling: Boolean(controller?.signal.aborted), status: entry.value.status };
    entry.cancelledByName = typeof actorName === 'string' && actorName.trim() ? actorName.trim().slice(0, 40) : '協作者';
    entry.revision++;
    entry.summary = summarizeBoardRun(entry);
    this.notify(id, entry);
    diagnostic("run.cancel_requested",{runId:id,boardId});
    controller.abort();
    return { cancelling: true, status: entry.value.status };
  }
  boardSummaries(boardId, { limit = 8 } = {}) {
    this.prune();
    const entries = [...this.records.values()].filter(e => e.owner.boardId === boardId);
    const active = entries.filter(e => e.completedAt === null);
    const remaining = Math.max(0, limit - active.length);
    // A slower run can finish after a newer run. Apply the limit after sorting,
    // so the last entry matches the most recently completed result in history.
    const recent = remaining ? entries.filter(e => e.completedAt !== null)
      .sort((a, b) => a.completedAt - b.completedAt).slice(-remaining) : [];
    return (limit > 0 ? [...active, ...recent].slice(-limit) : []).map(e => structuredClone(e.summary));
  }
  history(owner, workflowId, { successfulOnly = false, limit = 10, maxBytes = this.maxRunBytes * 2 } = {}) {
    this.prune(); const result = []; let bytes = 2;
    // Most recently completed first, returned oldest-to-newest for Worker cache precedence.
    const candidates = [...this.records.values()].filter(e => e.completedAt !== null && sameOwner(e.owner, owner) && (workflowId === undefined || e.workflowId === workflowId) && (!successfulOnly || e.value.status === 'success')).reverse().sort((a,b) => b.completedAt - a.completedAt);
    for (const e of candidates) {
      if (result.length >= limit || bytes + e.bytes + 1 > maxBytes) break;
      result.push(structuredClone(e.value)); bytes += e.bytes + 1;
    }
    return result.reverse();
  }
  update(id, event, { ownedSnapshot = false, immutableNodes = false } = {}) {
    const e = this.records.get(id); if (!e || e.completedAt !== null) return;
    let value = { ...event, id, workflowId: e.workflowId, createdAt: e.value.createdAt, snapshotVersion: e.value.snapshotVersion, targetNodeId: e.value.targetNodeId };
    if (event.status !== "running" && !terminalRun(event.status)) return;
    if (terminalRun(value.status)) value.finishedAt ??= new Date(this.now()).toISOString();
    const measure = ownedSnapshot && immutableNodes ? record => {
      const nodes = record.nodeRuns ?? [];
      const snapshot = record.snapshot;
      let bytes = sizeOf({ ...record, snapshot: undefined, nodeRuns: [] }) + Math.max(0, nodes.length - 1);
      if (snapshot !== undefined) {
        let graphBytes = snapshot && typeof snapshot === 'object' ? this.immutableGraphSizes.get(snapshot) : undefined;
        if (graphBytes === undefined) {
          graphBytes = sizeOf(snapshot);
          if (snapshot && typeof snapshot === 'object') this.immutableGraphSizes.set(snapshot, graphBytes);
        }
        bytes += Buffer.byteLength(',"snapshot":') + graphBytes;
      }
      for (const node of nodes) {
        let nodeBytes = this.immutableNodeSizes.get(node);
        if (nodeBytes === undefined) {
          if (Array.isArray(node.inputItems)) {
            const inputBytes = this.immutableInputSizes.get(node.inputItems) ?? sizeOf(node.inputItems);
            this.immutableInputSizes.set(node.inputItems, inputBytes);
            // Replace just the two bytes of the empty array with its actual JSON size.
            nodeBytes = sizeOf({ ...node, inputItems: [] }) - 2 + inputBytes;
          } else {
            nodeBytes = sizeOf(node);
          }
          this.immutableNodeSizes.set(node, nodeBytes);
        }
        bytes += nodeBytes;
      }
      return bytes;
    } : sizeOf;
    let bytes = this.charge(measure(value));
    if (bytes > this.maxRunBytes || !this.makeRoom(bytes - e.bytes, 0, id)) {
      this.active.get(id)?.abort();
      value = { id, workflowId: e.workflowId, targetNodeId: e.value.targetNodeId, snapshotVersion: e.value.snapshotVersion, createdAt: e.value.createdAt, startedAt: e.value.startedAt, status: 'failed', errorCode: 'RUN_RESULT_LIMIT', error: '執行結果超過記憶體上限，已停止保留本次結果。', nodeRuns: [], finishedAt: new Date(this.now()).toISOString() };
      bytes = this.charge(sizeOf(value));
    }
    if (terminalRun(value.status)) {
      value.finishedAt ??= new Date(this.now()).toISOString();
      e.completedAt = this.now();
    }
    if (value.status !== e.value.status) diagnostic("run.status", {runId:id,boardId:e.owner.boardId,status:value.status,code:value.errorCode,bytes,durationMs:this.now()-Date.parse(value.createdAt)});
    const previous = e.value.nodeRuns ?? [];
    for (let i=diagnosticsEnabled?Math.max(0,previous.length-1):(value.nodeRuns??[]).length;i<(value.nodeRuns??[]).length;i++) {
      const node=value.nodeRuns[i];
      if(previous[i]?.status===node.status) continue;
      diagnostic("run.node", {runId:id,boardId:e.owner.boardId,nodeId:node.nodeId,status:node.status,durationMs:node.durationMs,count:Object.values(node.outputItemsByPort??{}).reduce((n,items)=>n+(Array.isArray(items)?items.length:0),0)});
    }
    this.bytes += bytes - e.bytes; e.bytes = bytes;
    // Worker notifications already own a deep copy. Other callers still get isolation.
    e.value = ownedSnapshot ? value : structuredClone(value);
    e.revision++;
    e.summary = summarizeBoardRun(e);
    this.notify(id, e);
  }
  fail(id, error) {
    const e = this.records.get(id); if (!e || e.completedAt !== null) return;
    this.update(id, { ...e.value, status: this.active.get(id)?.signal.aborted ? 'cancelled' : 'failed', errorCode: this.active.get(id)?.signal.aborted ? "RUN_CANCELLED" : "RUN_FAILED", error: error instanceof Error ? error.message : String(error) });
  }
  cancel(id, owner) {
    this.prune();
    const entry = this.records.get(id);
    if (!sameOwner(entry?.owner, owner)) return undefined;
    const run = entry.value;
    if (terminalRun(run.status)) return { cancelling: false, status: run.status };
    diagnostic("run.cancel_requested",{runId:id});
    this.active.get(id)?.abort(); return { cancelling: true, status: run.status };
  }
  finish(id) {
    const e = this.records.get(id);
    if (e && e.completedAt === null) this.fail(id, Error('執行未回傳結束狀態。'));
    this.active.delete(id); this.prune();
    return e?.value.status;
  }
  abortAll() { for (const controller of this.active.values()) controller.abort(); }
}
