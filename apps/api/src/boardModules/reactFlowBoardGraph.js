import { BoardPersistenceError } from "./errors.js";
import { nodeKinds } from "../../../worker/src/nodes/registry.js";
import { defaultDiscordConfig, validDiscordAudience } from "../../../../packages/shared/src/discordMessage.js";
import { hasDiscordWebhook } from "../../../../packages/shared/src/boardTransferUrl.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const WORKFLOW_NODE_TYPES = new Set(nodeKinds);

export function classifyReactFlowNode(type, { additionalCanvasNodeTypes = [] } = {}) {
  if (type === "stickyNote" || additionalCanvasNodeTypes.includes(type)) return "canvas";
  if (WORKFLOW_NODE_TYPES.has(type)) return "workflow";
  throw new BoardPersistenceError("UNKNOWN_NODE_TYPE", `Unregistered React Flow node type: ${type}.`, 422);
}

function validateGraph(graph) {
  if (!isRecord(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) ||
      (graph.groups !== undefined && !Array.isArray(graph.groups))) {
    throw new BoardPersistenceError("INVALID_BOARD_GRAPH", "React Flow board graph must contain nodes and edges.");
  }
  const nodeIds = new Set();
  for (const node of graph.nodes) {
    if (!isRecord(node) || typeof node.id !== "string" || !node.id || nodeIds.has(node.id) ||
        typeof node.type !== "string" || !isRecord(node.position) ||
        !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y) || !isRecord(node.data)) {
      throw new BoardPersistenceError("INVALID_BOARD_GRAPH", "React Flow board contains an invalid node.");
    }
    if (node.type === "discord") {
      const config = node.data.config;
      // Allow incomplete drafts, never store a Webhook URL or a credential field.
      if (!isRecord(config) || hasDiscordWebhook(JSON.stringify(node.data)) ||
          !validDiscordAudience(config) ||
          Object.keys(config).some(key => !Object.hasOwn(defaultDiscordConfig, key) ||
            typeof config[key] !== typeof defaultDiscordConfig[key])) {
        throw new BoardPersistenceError("INVALID_BOARD_GRAPH", "Invalid Discord node settings.", 422);
      }
    }
    nodeIds.add(node.id);
  }
  const edgeIds = new Set();
  for (const edge of graph.edges) {
    if (!isRecord(edge) || typeof edge.id !== "string" || !edge.id || edgeIds.has(edge.id) ||
        typeof edge.source !== "string" || typeof edge.target !== "string" ||
        !nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      throw new BoardPersistenceError("INVALID_BOARD_GRAPH", "React Flow board contains an invalid connection.");
    }
    edgeIds.add(edge.id);
  }
  const groupIds = new Set();
  for (const group of graph.groups ?? []) {
    if (!isRecord(group) || typeof group.id !== "string" || !group.id || groupIds.has(group.id) || typeof group.name !== "string" ||
        !Array.isArray(group.nodeIds) || !Array.isArray(group.edgeIds) ||
        !group.nodeIds.every(id => nodeIds.has(id)) || !group.edgeIds.every(id => edgeIds.has(id))) {
      throw new BoardPersistenceError("INVALID_BOARD_GRAPH", "React Flow board contains a group with unresolved references or duplicate ID.");
    }
    groupIds.add(group.id);
  }
  return { nodeIds, edgeIds };
}

// stickyNote is the editor's existing type for sticky notes, text and shapes.
// All other node types remain in the Workflow module and retain their settings.
export function splitReactFlowBoardGraph(graph, classificationOptions) {
  validateGraph(graph);
  const canvasNodes = graph.nodes.filter(node => classifyReactFlowNode(node.type, classificationOptions) === "canvas");
  const canvasNodeIds = new Set(canvasNodes.map(node => node.id));
  const workflowNodes = graph.nodes.filter(node => classifyReactFlowNode(node.type, classificationOptions) === "workflow");
  const canvasConnections = [];
  const workflowEdges = [];
  for (const edge of graph.edges) {
    (canvasNodeIds.has(edge.source) || canvasNodeIds.has(edge.target) ? canvasConnections : workflowEdges).push(edge);
  }
  return {
    canvas: { objects: canvasNodes, connections: canvasConnections, groups: graph.groups ?? [] },
    workflow: { nodes: workflowNodes, edges: workflowEdges },
  };
}

export function mergeReactFlowBoardGraph(canvas, workflow) {
  if (!isRecord(canvas) || !Array.isArray(canvas.objects) || !Array.isArray(canvas.connections) || !Array.isArray(canvas.groups) ||
      !isRecord(workflow) || !Array.isArray(workflow.nodes) || !Array.isArray(workflow.edges)) {
    throw new BoardPersistenceError("INVALID_BOARD_GRAPH", "Stored canvas or workflow module is invalid.");
  }
  const graph = {
    nodes: [...canvas.objects, ...workflow.nodes],
    edges: [...canvas.connections, ...workflow.edges],
    groups: canvas.groups,
  };
  validateGraph(graph);
  return graph;
}
