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

export function isTriggerNode(kind: string | undefined): boolean {
  return getNodeDefinition(kind)?.isTrigger === true;
}

export function getTriggerDefinition(): NodeDefinition | undefined {
  return executableNodeKinds.map((kind) => nodeRegistry[kind]).find((definition) => definition.isTrigger);
}
