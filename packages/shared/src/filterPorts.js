// Filter's discarded results remain inspectable, but are not workflow routes.
export const FILTER_OUTPUT_HANDLES = Object.freeze(["main"]);
export const FILTER_RESULT_PORTS = Object.freeze(["main", "discarded"]);
export function isInspectionOnlyPort(port) { return port === "discarded"; }
export function connectableResultPorts(outputs = {}) {
  return Object.keys(outputs).filter(port => !isInspectionOnlyPort(port));
}
// Older builds persisted discarded (and, briefly, true/false) as Filter edges.
// Do not mutate imported/stored graphs: require an explicit user repair.
export function legacyFilterEdges(nodes, edges) {
  const filters = new Set(nodes.filter(node => node.type === "filter").map(node => node.id));
  return edges.filter(edge => filters.has(edge.source) && !FILTER_OUTPUT_HANDLES.includes(edge.sourceHandle || "main"));
}
export function legacyFilterEdgeMessage(edge) {
  return `Filter 舊版不相容連線 ${edge.id} (${edge.source} → ${edge.target}, ${edge.sourceHandle})：請移除舊連線；如需不符合條件的分流，請使用 IF 的 False 端口。`;
}

// Call only after explicit confirmation. Keep all nodes and unrelated edges/groups.
export function removeLegacyFilterEdges(graph) {
  const ids = new Set(legacyFilterEdges(graph.nodes, graph.edges).map(edge => edge.id));
  return { ...graph, edges: graph.edges.filter(edge => !ids.has(edge.id)),
    ...(graph.groups !== undefined && { groups: graph.groups.map(group => ({ ...group, edgeIds: group.edgeIds.filter(id => !ids.has(id)) })) }) };
}
