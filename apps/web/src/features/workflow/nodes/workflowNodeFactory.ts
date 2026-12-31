import { CONDITION_VERSION } from "../../../../../../packages/shared/src/conditionConfig.js";
import { demoStationsUrl as stationUrl } from "../../../../../../packages/shared/src/demoSample.js";
import type { ExecutableNodeKind } from "./nodeDefinition";
import { getNodeDefinition } from "./registry";
import type { WorkflowEdge, WorkflowNode, WorkflowNodeKind } from "../types/workflow";

export function createWorkflowNode(kind: WorkflowNodeKind, id: string, position: { x: number; y: number }): WorkflowNode {
  const definition = getNodeDefinition(kind);
  if (!definition) throw Error(`未註冊的 Workflow 節點：${kind}`);
  const createConfig = definition.createConfig ?? definition.defaultConfig;
  return {
    id,
    type: kind,
    position,
    selected: true,
    data: {
      label: "",
      config: createConfig(),
    },
  };
}

const bikes = "available_rent_bikes";
const starterLayout: [ExecutableNodeKind, string, Record<string, unknown>][] = [
  ["manualTrigger", "trigger-1", { initialItems: [{}] }],
  ["httpRequest", "http-1", { method: "GET", url: stationUrl, urlMode: "fixed", query: [], headers: [], bodyEnabled: false, timeout: 10000 }],
  ["filter", "filter-1", {
    conditionVersion: CONDITION_VERSION, combine: "and", typeValidation: "strict", ignoreCase: false,
    conditions: [{ type: "number", operator: "gt", left: { kind: "path", segments: [bikes] }, right: { kind: "literal", value: 5 } }],
  }],
  ["sort", "sort-1", { fields: [{ field: bikes, direction: "desc" }] }],
  ["limit", "limit-1", { count: 10, position: "first" }],
  ["output", "output-1", {}],
];

export function createStarterGraph() {
  const nodes: WorkflowNode[] = starterLayout.map(([kind, id, config], i) => {
    const definition = getNodeDefinition(kind)!;
    return {
      id,
      type: kind,
      position: { x: 80 + 210 * i, y: 160 },
      data: {
        label: definition.initialLabel ?? definition.displayName,
        config: structuredClone(config),
      },
    };
  });
  const edges: WorkflowEdge[] = nodes.slice(1).map((node, i) => ({
    id: "e" + (i + 1), source: nodes[i].id, target: node.id,
    sourceHandle: "main",
  }));
  return { nodes, edges };
}
