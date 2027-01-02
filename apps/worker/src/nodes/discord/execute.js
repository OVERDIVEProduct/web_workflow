import { buildDiscordMessages, getDiscordMentionMode, includeDiscordAudience, isDiscordBroadcast, MAX_DISCORD_MESSAGES } from "../../../../../packages/shared/src/discordMessage.js";

const deliveryErrors = new Set([
  "DISCORD_RATE_LIMIT", "DISCORD_CONNECTION_NOT_FOUND", "DISCORD_UNAVAILABLE", "DISCORD_FORBIDDEN",
  "DISCORD_MEMBER_NOT_FOUND", "DISCORD_CHANGED", "DISCORD_MESSAGE_TOO_LONG",
  "DISCORD_BROADCAST_LIMIT",
]);

// Multiple input routes can schedule the same node repeatedly. Keep the send
// budget on the run, never on a node or the process-wide registry.
export function createDiscordDelivery(sendDiscord) {
  return { sendDiscord, sent: 0, broadcastConnections: new Set() };
}

export async function executeDiscord(config, input, delivery, signal) {
  if (!input.length) return { main: [] };
  if (!config.connectionId) throw Error("DISCORD_NO_CONNECTION");
  const send = delivery?.sendDiscord;
  const batch = typeof send?.sendBatch === "function";
  if (!batch && typeof send !== "function") throw Error("DISCORD_UNAVAILABLE");
  // A single-message transport must reject the whole digest before the first send.
  const messages = buildDiscordMessages(config, input, { allowSplit: batch || send.supportsBatching === true });
  const mode = getDiscordMentionMode(config);
  if (batch && mode !== "none") throw Error("DISCORD_FORBIDDEN");
  if (isDiscordBroadcast(mode)) {
    if (delivery.broadcastConnections.has(config.connectionId)) throw Error("DISCORD_BROADCAST_LIMIT");
    delivery.broadcastConnections.add(config.connectionId);
  }
  if (delivery.sent + messages.length > MAX_DISCORD_MESSAGES) throw Error("DISCORD_ITEM_LIMIT");
  try {
    if (batch) {
      // The demo broker must check the complete digest against its shared quota before sending.
      signal?.throwIfAborted();
      await send.sendBatch(messages, signal);
      delivery.sent += messages.length;
    } else {
      for (const [index, payload] of messages.entries()) {
        signal?.throwIfAborted();
        const notify = includeDiscordAudience(config, index);
        const memberIds = notify ? (config.memberIds ?? []) : [];
        await send(config.connectionId, payload, signal, memberIds, notify ? mode : "none");
        delivery.sent++;
      }
    }
  } catch (error) {
    // Never include the transport error, webhook URL or response body in run history.
    if (signal?.aborted) throw Error("RUN_CANCELLED");
    if (delivery.sent && error?.message !== "DISCORD_BROADCAST_LIMIT") throw Error("DISCORD_PARTIAL_SEND");
    throw Error(deliveryErrors.has(error?.message) ? error.message : "DISCORD_SEND_FAILED");
  }
  return { main: [{ json: { sent: messages.length, items: input.length } }] };
}
