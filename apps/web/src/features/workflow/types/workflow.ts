import type { Edge, Node } from "@xyflow/react";

export type WorkflowNodeKind =
  | "manualTrigger"
  | "httpRequest"
  | "filter"
  | "set"
  | "sort"
  | "limit"
  | "if"
  | "output"
  | "stickyNote";
export type WorkflowNodeData = {
  label: string;
  config?: Record<string, unknown>;
  templateGeometry?: { width: number; height: number };
  templateGrouped?: boolean;
  templateAddedToGroup?: string;
  journeyCell?: { row: number; column: number };
  learningCell?: { column: number; order: number };
  templateLayout?: { id: string; kind: "org-chart" | "learning-map" | "journey-map" | "mind-map" | "flowchart" | "timeline" };
  timelineRole?: "milestone" | "event";
  timelineStageColor?: string;
  mindMapRoot?: boolean;
};
export type WorkflowNode = Node<WorkflowNodeData, WorkflowNodeKind>;
export type WorkflowEdge = Edge;
export type TemplateGroup = {
  id: string;
  name: string;
  templateId?: string;
  nodeIds: string[];
  edgeIds: string[];
};
export type WorkflowDocument = {
  id: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};
