import { buildDiscordMessages, MAX_DISCORD_MESSAGES } from "../../../../../packages/shared/src/discordMessage.js";

const deliveryErrors = new Set([
  "DISCORD_RATE_LIMIT", "DISCORD_CONNECTION_NOT_FOUND", "DISCORD_UNAVAILABLE", "DISCORD_FORBIDDEN",
]);

// Multiple input routes can schedule the same node repeatedly. Keep the send
// budget on the run, never on a node or the process-wide registry.
export function createDiscordDelivery(sendDiscord) {
  return { sendDiscord, sent: 0 };
}

export async function executeDiscord(config, input, delivery, signal) {
  if (!input.length) return { main: [] };
  if (!config.connectionId) throw Error("DISCORD_NO_CONNECTION");
  if (typeof delivery?.sendDiscord !== "function") throw Error("DISCORD_UNAVAILABLE");
  const messages = buildDiscordMessages(config, input);
  if (delivery.sent + messages.length > MAX_DISCORD_MESSAGES) throw Error("DISCORD_ITEM_LIMIT");
  for (const payload of messages) {
    if (signal?.aborted) throw Error("RUN_CANCELLED");
    try {
      await delivery.sendDiscord(config.connectionId, payload, signal);
      delivery.sent++;
    } catch (error) {
      // Never include the transport error, webhook URL or response body in run history.
      if (signal?.aborted) throw Error("RUN_CANCELLED");
      if (delivery.sent) throw Error("DISCORD_PARTIAL_SEND");
      throw Error(deliveryErrors.has(error?.message) ? error.message : "DISCORD_SEND_FAILED");
    }
  }
  return { main: [{ json: { sent: messages.length, items: input.length } }] };
}
