import { isJsonObject, normalizeItems } from "../../../../../packages/shared/src/workflowData.js";

export function validateWebhookConfig(config) {
  if (!["GET", "POST"].includes(config?.method)) throw Error("Invalid Webhook method");
}

// Manual previews use the same event shape without opening a Webhook endpoint.
export function executeWebhookTrigger(config, triggerData) {
  validateWebhookConfig(config);
  const event = triggerData === undefined
    ? { method: config.method, body: config.method === "GET" ? null : {}, query: {}, headers: {}, receivedAt: new Date().toISOString() }
    : triggerData;
  if (!isJsonObject(event) || event.method !== config.method) throw Error("Invalid Webhook event");
  return { main: normalizeItems(event) };
}
