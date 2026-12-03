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
      label: definition.creationLabel || "新節點",
      config: createConfig(),
    },
  };
}

const starterLayout: { kind: ExecutableNodeKind; id: string; position: { x: number; y: number } }[] = [
  { kind: "manualTrigger", id: "trigger-1", position: { x: 80, y: 160 } },
  { kind: "httpRequest", id: "http-1", position: { x: 390, y: 160 } },
  { kind: "output", id: "output-1", position: { x: 700, y: 160 } },
];

export function createStarterGraph() {
  const nodes: WorkflowNode[] = starterLayout.map(({ kind, id, position }) => {
    const definition = getNodeDefinition(kind)!;
    return {
      id,
      type: kind,
      position,
      data: {
        label: definition.initialLabel ?? definition.displayName,
        ...(definition.initialConfig ? { config: structuredClone(definition.initialConfig) } : {}),
      },
    };
  });
  const edges: WorkflowEdge[] = [
    { id: "e1", source: "trigger-1", target: "http-1" },
    { id: "e2", source: "http-1", target: "output-1" },
  ];
  return { nodes, edges };
}
