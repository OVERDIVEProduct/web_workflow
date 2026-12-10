import { MAX_ITEMS } from "../../executionLimits.js";
import { isInitialItems, normalizeItems } from "../../../../../packages/shared/src/workflowData.js";

export function executeManualTrigger(config) {
  const initialItems =
    config.initialItems === undefined ? [{}] : config.initialItems;
  if (!isInitialItems(initialItems))
    throw Error(
      "Initial Items must be a JSON object or an array of JSON objects",
    );
  if (Array.isArray(initialItems) && initialItems.length > MAX_ITEMS)
    throw Error("Item limit exceeded");
  return { main: normalizeItems(initialItems) };
}
