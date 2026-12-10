// Process-local, bounded execution results. Each record owns its identity, scope,
// controller and lifecycle; only completed records may be evicted.
export const terminalRun = status => ['success', 'failed', 'cancelled'].includes(status);
export const validExecutionSession = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const sameOwner = (a,b) => a && b && a.kind === b.kind && a.id === b.id && a.boardId === b.boardId;
const sizeOf = value => Buffer.byteLength(JSON.stringify(value));
export class RunStore {
  constructor({ ttlMs = 30 * 60_000, maxRuns = 64, maxBytes = 64_000_000, maxRunBytes = 8_000_000, maxActive = 8, now = Date.now, active = new Map() } = {}) {
    Object.assign(this, { ttlMs, maxRuns, maxBytes, maxRunBytes, maxActive, now, active });
    this.records = new Map();
    this.bytes = 0;
  }
  remove(id) { const entry = this.records.get(id); if (!entry || this.active.has(id)) return false; this.bytes -= entry.bytes; return this.records.delete(id); }
  prune() {
    for (const [id, e] of this.records) if (e.completedAt !== null && this.now() - e.completedAt >= this.ttlMs) this.remove(id);
  }
  // Reserve metadata space even for queued runs so a compact terminal error
  // fits the aggregate byte budget if a result grows too large.
  charge(bytes) { return Math.max(bytes, Math.min(1024, this.maxRunBytes)); }
  makeRoom(extraBytes = 0, extraRuns = 0, except) {
    this.prune();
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
  begin({ id, owner, workflowId, targetNodeId, snapshotVersion, controller }) {
    if (!owner || this.records.has(id) || this.active.size >= this.maxActive) return false;
    const value = { id, workflowId, targetNodeId, snapshotVersion, status: 'queued', nodeRuns: [], createdAt: new Date(this.now()).toISOString() };
    const bytes = this.charge(sizeOf(value));
    if (bytes > this.maxRunBytes || !this.makeRoom(bytes, 1)) return false;
    this.records.set(id, { owner: { ...owner }, workflowId, value, bytes, completedAt: null });
    this.bytes += bytes; this.active.set(id, controller); return true;
  }
  get(id, owner) { this.prune(); const e = this.records.get(id); return sameOwner(e?.owner, owner) ? structuredClone(e.value) : undefined; }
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
  update(id, event) {
    const e = this.records.get(id); if (!e || e.completedAt !== null) return;
    let value = { ...event, id, workflowId: e.workflowId, createdAt: e.value.createdAt, snapshotVersion: e.value.snapshotVersion, targetNodeId: e.value.targetNodeId };
    if (event.status !== "running" && !terminalRun(event.status)) return;
    if (terminalRun(value.status)) value.finishedAt ??= new Date(this.now()).toISOString();
    let bytes = this.charge(sizeOf(value));
    if (bytes > this.maxRunBytes || !this.makeRoom(bytes - e.bytes, 0, id)) {
      this.active.get(id)?.abort();
      value = { id, workflowId: e.workflowId, targetNodeId: e.value.targetNodeId, snapshotVersion: e.value.snapshotVersion, createdAt: e.value.createdAt, startedAt: e.value.startedAt, status: 'failed', errorCode: 'RUN_RESULT_LIMIT', error: '執行結果超過記憶體上限，已停止保留本次結果。', nodeRuns: [], finishedAt: new Date(this.now()).toISOString() };
      bytes = this.charge(sizeOf(value));
    }
    if (terminalRun(value.status)) {
      value.finishedAt ??= new Date(this.now()).toISOString();
      e.completedAt = this.now(); bytes = this.charge(sizeOf(value));
    }
    this.bytes += bytes - e.bytes; e.bytes = bytes; e.value = structuredClone(value);
  }
  fail(id, error) {
    const e = this.records.get(id); if (!e || e.completedAt !== null) return;
    this.update(id, { ...e.value, status: this.active.get(id)?.signal.aborted ? 'cancelled' : 'failed', errorCode: this.active.get(id)?.signal.aborted ? "RUN_CANCELLED" : "RUN_FAILED", error: error instanceof Error ? error.message : String(error) });
  }
  cancel(id, owner) {
    const run = this.get(id, owner); if (!run) return undefined;
    if (terminalRun(run.status)) return { cancelling: false, status: run.status };
    this.active.get(id)?.abort(); return { cancelling: true, status: run.status };
  }
  finish(id) {
    const e = this.records.get(id);
    if (e && e.completedAt === null) this.fail(id, Error('執行未回傳結束狀態。'));
    this.active.delete(id); this.prune();
  }
  abortAll() { for (const controller of this.active.values()) controller.abort(); }
}
