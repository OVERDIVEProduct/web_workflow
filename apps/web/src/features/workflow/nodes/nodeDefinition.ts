import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import type { WorkflowNodeKind } from "../types/workflow";

export type NodeConfig = Record<string, unknown>;
export type ExecutableNodeKind = Exclude<WorkflowNodeKind, "stickyNote">;

export type NodeSettingsProps = {
  config: NodeConfig;
  onChange: (patch: NodeConfig) => void;
};

export type NodeDefinition = {
  kind: ExecutableNodeKind;
  name: string;
  displayName: string;
  runLabel: string;
  toolTag: string;
  toolName: string;
  toolSummary: string;
  toolOrder: number;
  maxInstances?: number;
  maxInstancesError?: string;
  missingTriggerError?: string;
  isTrigger?: boolean;
  description: string;
  icon: string;
  Icon?: LucideIcon;
  creationLabel?: string;
  initialLabel?: string;
  initialConfig?: NodeConfig;
  inputHandles: string[];
  outputHandles: string[];
  /** Result-view / pin categories; defaults to connectable handles. */
  resultPorts?: string[];
  defaultConfig: () => NodeConfig;
  createConfig?: () => NodeConfig;
  initializeConfig: (config: NodeConfig) => NodeConfig;
  Settings?: ComponentType<NodeSettingsProps>;
  /** Validates and, where legacy drafts require it, normalizes node config. */
  prepareConfig: (config: NodeConfig) => { config: NodeConfig; error?: string };
};
