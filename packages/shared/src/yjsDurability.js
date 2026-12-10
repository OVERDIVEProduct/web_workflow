// y-websocket reserves 0..3. This extension is an application-level durability
// barrier, not a Yjs sync acknowledgement. Both ends must support it.
export const YJS_DURABILITY_MESSAGE = 4;
export const YJS_DURABILITY_TIMEOUT_MS = 15000;

// Project the same document on both sides. Concurrent deletion can leave a
// dangling edge or group in the CRDT. Never project a dangling reference into
// MySQL or the editor; retain the CRDT entry for normal merge/undo semantics.
export function projectYjsGraph(doc, includeGroups = true) {
  const nodes = [];
  const nodeMap = doc.getMap('nodes');
  nodeMap.forEach((record, id) => {
    const base = JSON.parse(String(record.get('base') ?? '{}'));
    nodes.push({ ...base, id, position: { x: Number(record.get('x') ?? 0), y: Number(record.get('y') ?? 0) },
      data: { ...base.data, label: String(record.get('label') ?? '') } });
  });
  const edges = [];
  doc.getMap('edges').forEach(value => {
    const edge = JSON.parse(value);
    if (nodeMap.has(edge.source) && nodeMap.has(edge.target)) edges.push(edge);
  });
  if (!includeGroups) return { nodes, edges };
  const groups = [];
  const addedMembers = new Map(), addedEdges = new Map();
  for (const node of nodes) {
    const id = node.data.templateAddedToGroup;
    if (id) addedMembers.set(id, [...addedMembers.get(id) ?? [], node.id]);
  }
  for (const edge of edges) {
    const id = edge.data?.templateAddedToGroup;
    if (typeof id === 'string') addedEdges.set(id, [...addedEdges.get(id) ?? [], edge.id]);
  }
  const visibleEdges = new Set(edges.map(edge => edge.id));
  doc.getMap('templateGroups').forEach(value => {
    const group = JSON.parse(value);
    const nodeIds = [...new Set([...group.nodeIds, ...addedMembers.get(group.id) ?? []])].filter(id => nodeMap.has(id));
    if (!nodeIds.length) return;
    const edgeIds = [...new Set([...group.edgeIds, ...addedEdges.get(group.id) ?? []])].filter(id => visibleEdges.has(id));
    groups.push({ ...group, nodeIds, edgeIds });
  });
  const groupedIds = new Set(groups.flatMap(group => group.nodeIds));
  return { nodes: nodes.map(node => {
    if (!node.data.templateGeometry) return node;
    if (groupedIds.has(node.id)) return { ...node, draggable: false, data: { ...node.data, templateGrouped: true } };
    if (!node.data.templateGrouped) return node;
    const data = { ...node.data }; delete data.templateGrouped;
    return { ...node, draggable: true, connectable: true, data };
  }), edges, groups };
}

// One in-flight barrier per connection. A receipt for an earlier edit cannot
// confirm a later edit, and a receipt from a previous connection is ignored.
export class DurabilityTracker {
  generation = 0;
  confirmed = 0;
  sequence = 0;
  inflight = null;
  online = false;
  receipt = null;
  change() { this.generation++; }
  reconnect() { this.online = false; this.inflight = null; this.receipt = null; }
  synced() { this.online = true; }
  begin() {
    if (!this.online || this.inflight) return null;
    const request = { id: ++this.sequence, generation: this.generation };
    this.inflight = request; return request;
  }
  acknowledge(receipt) {
    if (!this.online || !this.inflight || receipt?.id !== this.inflight.id ||
      !Number.isSafeInteger(receipt.updateSeq) || receipt.updateSeq < 0 ||
      !Number.isSafeInteger(receipt.boardRevision) || receipt.boardRevision < 0 ||
      !['canvas', 'workflow'].every(key => Number.isSafeInteger(receipt.moduleRevisions?.[key]) && receipt.moduleRevisions[key] >= 0)) return false;
    this.confirmed = this.inflight.generation;
    this.inflight = null; this.receipt = receipt; return true;
  }
  get dirty() { return this.confirmed !== this.generation; }
  get saved() { return this.online && !this.dirty && !!this.receipt && !this.inflight; }
}
