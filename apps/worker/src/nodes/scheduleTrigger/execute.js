import { validateSchedule } from "../../../../../packages/shared/src/triggerSchedule.js";
import { isJsonObject, normalizeItems } from "../../../../../packages/shared/src/workflowData.js";

// A manual preview produces a sample event without activating the schedule.
export function executeScheduleTrigger(config, triggerData) {
  validateSchedule(config);
  const event = triggerData === undefined
    ? { scheduledAt: new Date().toISOString(), timeZone: config.timeZone }
    : triggerData;
  if (!isJsonObject(event) || event.timeZone !== config.timeZone ||
      typeof event.scheduledAt !== "string" || !Number.isFinite(Date.parse(event.scheduledAt))) {
    throw Error("Invalid schedule event");
  }
  return { main: normalizeItems(event) };
}
