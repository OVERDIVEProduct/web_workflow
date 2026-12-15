// Shared by the editor and the durable server write path.
export const paidTemplates = Object.freeze([
  { id: 'mind-map', productId: 'template-mind-map', name: '心智圖', price: 500, description: '整理想法、延伸主題與建立知識關聯。' },
  { id: 'learning-map', productId: 'template-learning-map', name: '學習地圖', price: 500, description: '規劃學習路徑、階段與學習內容。' },
  { id: 'journey-map', productId: 'template-journey-map', name: '使用者旅程圖', price: 500, description: '整理使用者各階段的行為、感受與接觸點。' },
].map(Object.freeze));

export const paidTemplate = id => paidTemplates.find(item => item.id === id);
export function nodeTemplateId(node, groups = []) {
  if (!node) return undefined;
  return node?.data?.templateAccess?.templateId ?? node?.data?.templateLayout?.kind ??
    (node?.data?.journeyCell ? 'journey-map' : node?.data?.learningCell ? 'learning-map' : undefined) ??
    groups.find(group => group.nodeIds.includes(node.id))?.templateId;
}

export function markTemplateGraph(graph, origin) {
  return { ...graph, nodes: graph.nodes.map(node => {
    const templateId = nodeTemplateId(node, graph.groups);
    return !paidTemplate(templateId) ? node : { ...node, data: { ...node.data,
      templateAccess: { templateId, origin } } };
  }) };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}
function storedNode(node) {
  if (!node) return null;
  const { selected, dragging, resizing, measured, ...stored } = node;
  return stored;
}
const equal = (left, right) => JSON.stringify(stable(left)) === JSON.stringify(stable(right));

/** Returns the blocked product; never trusts new provenance to downgrade existing content. */
export function templateMutationIssue(before, after, unlocked = []) {
  const owned = new Set(unlocked);
  const previous = new Map(before.nodes.map(node => [node.id, node]));
  const next = new Map(after.nodes.map(node => [node.id, node]));
  for (const node of after.nodes) {
    const old = previous.get(node.id);
    const oldId = nodeTemplateId(old, before.groups);
    const id = nodeTemplateId(node, after.groups);
    if (old && paidTemplate(oldId) && (oldId !== id ||
        !equal(old.data.templateAccess, node.data.templateAccess))) {
      return { templateId: oldId, reason: 'provenance' };
    }
    if (!old && paidTemplate(id) && !owned.has(id)) return { templateId: id, reason: 'add' };
    if (old && id !== oldId && paidTemplate(id) && !owned.has(id)) return { templateId: id, reason: 'add' };
  }
  const imported = before.nodes.filter(node => node.data.templateAccess?.origin === 'imported' &&
    paidTemplate(nodeTemplateId(node, before.groups)) && !owned.has(nodeTemplateId(node, before.groups)));
  for (const node of imported) {
    const id = nodeTemplateId(node, before.groups);
    if (!equal(storedNode(node), storedNode(next.get(node.id)))) return { templateId: id, reason: 'readonly' };
    const related = graph => graph.edges.filter(edge => edge.source === node.id || edge.target === node.id)
      .map(({ selected, ...edge }) => edge).sort((a, b) => a.id.localeCompare(b.id));
    if (!equal(related(before), related(after))) return { templateId: id, reason: 'readonly' };
    const groups = graph => (graph.groups ?? []).filter(group => group.nodeIds.includes(node.id));
    if (!equal(groups(before), groups(after))) return { templateId: id, reason: 'readonly' };
  }
  return null;
}
