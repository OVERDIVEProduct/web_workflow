import type { ExecutableNodeKind, NodeDefinition } from "./nodeDefinition";
import { manualTriggerDefinition } from "./manualTrigger/definition";
import { webhookTriggerDefinition } from "./automatic/definitions";
import { scheduleTriggerDefinition } from "./scheduleTrigger/definition";
import { httpRequestDefinition } from "./httpRequest/definition";
import { discordDefinition } from "./discord/definition";
import { filterDefinition } from "./filter/definition";
import { ifDefinition } from "./if/definition";
import { setDefinition } from "./set/definition";
import { sortDefinition } from "./sort/definition";
import { limitDefinition } from "./limit/definition";
import { splitOutDefinition } from "./splitOut/definition";
import { outputDefinition } from "./output/definition";
import { t, type TranslationKey } from "../../preferences/translations";

export const nodeRegistry: Readonly<Record<ExecutableNodeKind, NodeDefinition>> = Object.freeze({
  manualTrigger: manualTriggerDefinition,
  webhookTrigger: webhookTriggerDefinition,
  scheduleTrigger: scheduleTriggerDefinition,
  httpRequest: httpRequestDefinition,
  discord: discordDefinition,
  filter: filterDefinition,
  if: ifDefinition,
  set: setDefinition,
  sort: sortDefinition,
  limit: limitDefinition,
  splitOut: splitOutDefinition,
  output: outputDefinition,
});

export const executableNodeKinds = Object.freeze(Object.keys(nodeRegistry) as ExecutableNodeKind[]);

export function getNodeDefinition(kind: string | undefined): NodeDefinition | undefined {
  return kind && Object.hasOwn(nodeRegistry, kind)
    ? nodeRegistry[kind as ExecutableNodeKind]
    : undefined;
}

const localizedNodeKeys: Partial<Record<ExecutableNodeKind, TranslationKey>> = {
  if: "workflowNodeIf",
  sort: "workflowNodeSort",
  limit: "workflowNodeLimit",
  splitOut: "workflowNodeSplitOut",
  output: "workflowNodeOutput",
};

const nodeTypeKeys: Record<ExecutableNodeKind, TranslationKey> = {
  manualTrigger: "nodeTypeManual", webhookTrigger: "nodeTypeWebhook", scheduleTrigger: "nodeTypeSchedule",
  httpRequest: "nodeHttpRequest", discord: "nodeTypeDiscord", filter: "nodeFilter", if: "workflowNodeIf",
  set: "nodeSet", sort: "workflowNodeSort", limit: "workflowNodeLimit", splitOut: "workflowNodeSplitOut", output: "workflowNodeOutput",
};
export function getNodeTypeLabel(kind: string | undefined, language: "zh-TW" | "en"): string {
  const key = kind && nodeTypeKeys[kind as ExecutableNodeKind];
  return key ? t(language, key) : getNodeDefinition(kind)?.name ?? kind ?? "Node";
}

export function getNodeNamePlaceholder(kind: string | undefined, language: "zh-TW" | "en"): string {
  if (kind === "httpRequest") return t(language, "nodeDefaultHttp");
  if (kind === "webhookTrigger") return t(language, "nodeWebhookTrigger");
  if (kind === "scheduleTrigger") return t(language, "nodeScheduleTrigger");
  if (kind === "discord") return t(language, "nodeTypeDiscord");
  return t(language, "nodeDefaultName");
}

export function isDefaultNodeLabel(kind: string | undefined, label: unknown): boolean {
  const definition = getNodeDefinition(kind);
  return !!definition && typeof label === "string" && (!label.trim() ||
    [definition.creationLabel, definition.initialLabel, definition.displayName].includes(label));
}

/** Translate only registry-generated labels; preserve every user-edited node name. */
export function getNodeDisplayLabel(kind: string | undefined, label: unknown, language: "zh-TW" | "en"): string {
  const definition = getNodeDefinition(kind);
  if (!definition || typeof label !== "string") return typeof label === "string" ? label : definition?.displayName ?? "Node";
  const key = kind ? localizedNodeKeys[kind as ExecutableNodeKind] : undefined;
  if (!isDefaultNodeLabel(kind, label)) return label;
  return key ? t(language, key) : definition.initialLabel ?? definition.displayName;
}

export function isTriggerNode(kind: string | undefined): boolean {
  return getNodeDefinition(kind)?.isTrigger === true;
}

export function getTriggerDefinition(): NodeDefinition | undefined {
  return executableNodeKinds.map((kind) => nodeRegistry[kind]).find((definition) => definition.isTrigger);
}
