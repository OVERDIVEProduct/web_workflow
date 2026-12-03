import type { ComponentType } from "react";
import type { WorkflowNodeKind } from "../types/workflow";
import type { ConfigChange } from "../components/NodeConfigEditor";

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
  maxInstances?: number;
  description: string;
  icon: string;
  creationLabel?: string;
  inputHandles: string[];
  outputHandles: string[];
  defaultConfig: () => NodeConfig;
  initializeConfig: (config: NodeConfig) => NodeConfig;
  Settings?: ComponentType<NodeSettingsProps>;
  /** S1 keeps node-specific validation in the shared editor; S2 moves it here. */
  validate?: (config: NodeConfig) => string | null;
  configChanges?: (changes: ConfigChange[]) => ConfigChange[];
};
