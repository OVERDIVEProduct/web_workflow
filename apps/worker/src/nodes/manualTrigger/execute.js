import { isInitialItems, normalizeItems } from "../../../../../packages/shared/src/workflowData.js";

export function executeManualTrigger(config) {
  const initialItems =
    config.initialItems === undefined ? [{}] : config.initialItems;
  if (!isInitialItems(initialItems))
    throw Error(
      "Initial Items must be a JSON object or an array of JSON objects",
    );
  return { main: normalizeItems(initialItems) };
}
