import { remapParameterExpressions } from './expression.js';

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
    if (node.type !== 'stickyNote' && node.data?.config) node.data.config = remapParameterExpressions(node.type, node.data.config, nodeIds);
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
