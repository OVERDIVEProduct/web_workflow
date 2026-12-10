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
  templateGeometry?: { width: number; height: number };
  templateTextScale?: number;
  templateGrouped?: boolean;
  templateAddedToGroup?: string;
  journeyCell?: { row: number; column: number };
  learningCell?: { column: number; order: number };
  templateLayout?: { id: string; kind: "org-chart" | "learning-map" | "journey-map" | "mind-map" | "flowchart" | "timeline" };
  timelineRole?: "milestone" | "event";
  timelineStageColor?: string;
  mindMapRoot?: boolean;
  pinnedData?: PinnedData;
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
  groups?: TemplateGroup[];
};
