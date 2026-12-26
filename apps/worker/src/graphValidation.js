import { legacyFilterEdges, legacyFilterEdgeMessage } from "../../../packages/shared/src/filterPorts.js";
import { nodeRegistry, nodeKinds } from "./nodes/registry.js";
import { validateWebhookConfig } from "./nodes/webhookTrigger/execute.js";
import { validateSchedule } from "../../../packages/shared/src/triggerSchedule.js";

const KINDS = new Set(nodeKinds);

export function validateGraph(graph, triggerId) {
  const errors = [];
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges))
    return ["Invalid graph"];
  const nodes = new Map();
  for (const node of graph.nodes) {
    if (!node.id || nodes.has(node.id))
      errors.push(`Duplicate or missing node id: ${node.id}`);
    if (node.type !== "stickyNote" && !KINDS.has(node.type))
      errors.push(`Unknown node kind: ${node.type}`);
    nodes.set(node.id, node);
  }
  const legacyEdges = new Set(legacyFilterEdges(graph.nodes, graph.edges));
  const edgeIds = new Set();
  const adj = new Map();
  const edgeKeys = new Set();
  for (const edge of graph.edges) {
    const source = nodes.get(edge.source), target = nodes.get(edge.target);
    if (!source || !target) {
      errors.push(`Missing endpoint: ${edge.id}`);
      continue;
    }
    if (edgeIds.has(edge.id)) errors.push(`Duplicate edge id: ${edge.id}`);
    edgeIds.add(edge.id);
    if (source.type === "stickyNote" || target.type === "stickyNote") {
      errors.push("Sticky note cannot participate in execution");
      continue;
    }
    if (nodeRegistry[target.type]?.inputHandles.length === 0 || nodeRegistry[source.type]?.outputHandles.length === 0)
      errors.push(`Invalid direction: ${edge.id}`);
    const handle = edge.sourceHandle || "main";
    if (legacyEdges.has(edge)) errors.push(legacyFilterEdgeMessage(edge));
    else if (!nodeRegistry[source.type]?.outputHandles.includes(handle))
      errors.push(`Invalid source handle: ${edge.id}`);
    if (edge.targetHandle && !nodeRegistry[target.type]?.inputHandles.includes(edge.targetHandle))
      errors.push(`Invalid target handle: ${edge.id}`);
    const key = `${edge.source}|${handle}|${edge.target}`;
    if (edgeKeys.has(key)) errors.push(`Duplicate route: ${key}`);
    edgeKeys.add(key);
    adj.set(edge.source, [...(adj.get(edge.source) || []), edge.target]);
  }
  const colors = new Map();
  const visit = (id) => {
    if (colors.get(id) === 1) {
      errors.push("Workflow contains cycle");
      return;
    }
    if (colors.get(id) === 2) return;
    colors.set(id, 1);
    for (const dest of adj.get(id) || []) visit(dest);
    colors.set(id, 2);
  };
  for (const id of nodes.keys()) if (!colors.has(id)) visit(id);
  const triggers = graph.nodes.filter(node => KINDS.has(node.type) && nodeRegistry[node.type].inputHandles.length === 0);
  if (triggers.length > 1) {
    errors.push(triggers.every(node => node.type === "manualTrigger")
      ? "Only one Manual Trigger is allowed per workflow"
      : "Only one trigger is allowed per workflow");
  }
  const trigger = triggers.find(node => node.id === triggerId);
  if (!trigger) errors.push("Select a valid trigger");
  else {
    try {
      if (trigger.type === "webhookTrigger") validateWebhookConfig(trigger.data?.config);
      else if (trigger.type === "scheduleTrigger") validateSchedule(trigger.data?.config);
    }
    catch (error) { errors.push(error.message); }
  }
  return errors;
}
