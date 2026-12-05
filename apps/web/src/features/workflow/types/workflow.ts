import type { Edge, Node } from "@xyflow/react";
import type { PinnedData } from "../../../../../../packages/shared/src/pinnedData.js";

export type WorkflowNodeKind =
  | "manualTrigger"
  | "httpRequest"
  | "filter"
  | "set"
  | "sort"
  | "limit"
  | "splitOut"
  | "if"
  | "output"
  | "stickyNote";
export type WorkflowNodeData = {
  label: string;
  config?: Record<string, unknown>;
  pinnedData?: PinnedData;
};
export type WorkflowNode = Node<WorkflowNodeData, WorkflowNodeKind>;
export type WorkflowEdge = Edge;
export type WorkflowDocument = {
  id: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};
