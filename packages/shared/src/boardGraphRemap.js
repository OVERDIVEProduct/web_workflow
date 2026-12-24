import { remapParameterExpressions } from './expression.js';

// Row identity is local to each list. Reserve existing IDs before filling gaps
// so that importing an older backup never changes a valid later row.
function importedHttpRows(value, createId) {
  const rows = Array.isArray(value) ? value
    : Object.entries(value ?? {}).map(([name, raw]) => ({ name, value: String(raw ?? '') }));
  const reserved = new Set(rows.map(row => row?.id));
  const seen = new Set();
  return rows.map(row => {
    let id = row?.id;
    if (typeof id !== 'string' || !id.trim() || seen.has(id)) {
      do { id = createId(); } while (reserved.has(id) || seen.has(id));
    }
    seen.add(id);
    return { ...row, id, enabled: row?.enabled !== false };
  });
}

// Remap only structural references. User text, fixed parameters and sample data
// may legitimately equal an old ID; they are not foreign keys.
export function remapBoardGraphIds(graph, createId = () => crypto.randomUUID()) {
  const nodeIds = new Map(graph.nodes.map(n => [n.id, createId()]));
  const edgeIds = new Map(graph.edges.map(e => [e.id, createId()]));
  const groupIds = new Map((graph.groups ?? []).map(g => [g.id, createId()]));
  const layoutIds = new Map(groupIds);
  const out = structuredClone(graph);
  function remapGroupLink(data) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.templateAddedToGroup === 'string') {
      const next = groupIds.get(data.templateAddedToGroup);
      if (next) data.templateAddedToGroup = next;
      else delete data.templateAddedToGroup;
    }
    const layout = data.templateLayout;
    if (layout && typeof layout.id === 'string') {
      if (!layoutIds.has(layout.id)) layoutIds.set(layout.id, createId());
      layout.id = layoutIds.get(layout.id);
    }
  }
  for (const node of out.nodes) {
    node.id = nodeIds.get(node.id);
    if (typeof node.parentId === 'string' && nodeIds.has(node.parentId)) node.parentId = nodeIds.get(node.parentId);
    remapGroupLink(node.data);
    if (node.type !== 'stickyNote' && node.data?.config) {
      const config = remapParameterExpressions(node.type, node.data.config, nodeIds);
      if (node.type === 'httpRequest') {
        for (const key of ['query', 'headers']) {
          if (Object.hasOwn(config, key)) config[key] = importedHttpRows(config[key], createId);
        }
      }
      node.data.config = config;
    }
  }
  for (const edge of out.edges) {
    edge.id = edgeIds.get(edge.id);
    edge.source = nodeIds.get(edge.source);
    edge.target = nodeIds.get(edge.target);
    remapGroupLink(edge.data);
  }
  for (const group of out.groups ?? []) {
    group.id = groupIds.get(group.id);
    group.nodeIds = group.nodeIds.map(id => nodeIds.get(id));
    group.edgeIds = group.edgeIds.map(id => edgeIds.get(id));
  }
  return out;
}
