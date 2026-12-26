import type { TranslationKey } from "../../../preferences/translations";

const errors: Record<string, TranslationKey> = {
  DISCORD_INVALID_CONFIG: "discordInvalidConfig",
  DISCORD_INVALID_TEMPLATE: "discordInvalidTemplate",
  DISCORD_INVALID_IMAGE: "discordInvalidImage",
  DISCORD_INVALID_COLOR: "discordInvalidColor",
  DISCORD_MESSAGE_TOO_LONG: "discordMessageTooLong",
  DISCORD_EMPTY_MESSAGE: "discordMessageRequired",
  DISCORD_ITEM_LIMIT: "discordItemLimit",
  DISCORD_MISSING_FIELD: "discordMissingField",
  DISCORD_UNSAFE_CONTENT: "discordWebhookNotAllowed",
  DISCORD_INVALID_URL: "discordInvalidUrl",
  DISCORD_INVALID_NAME: "discordInvalidName",
  DISCORD_DUPLICATE: "discordDuplicate",
  DISCORD_CHANGED: "discordChanged",
  DISCORD_CONFIRM_CHANGE: "discordUrlWarning",
  DISCORD_INVALID_MEMBER: "discordInvalidMember",
  DISCORD_DUPLICATE_MEMBER: "discordDuplicateMember",
  DISCORD_MEMBER_LIMIT: "discordMemberLimit",
  DISCORD_MEMBER_NOT_FOUND: "discordMemberMissing",
  DISCORD_BROADCAST_LIMIT: "discordBroadcastLimit",
  DISCORD_LIMIT: "discordLimit",
  DISCORD_FORBIDDEN: "discordForbidden",
  DISCORD_UNAVAILABLE: "discordUnavailable",
  DISCORD_VERIFY_FAILED: "discordVerifyFailed",
  DISCORD_RATE_LIMIT: "discordRateLimit",
  DISCORD_CONNECTION_NOT_FOUND: "discordConnectionNotFound",
  DISCORD_NO_CONNECTION: "discordConnectionRequired",
  DISCORD_SEND_FAILED: "discordSendFailed",
  DISCORD_PARTIAL_SEND: "discordPartialSend",
};

export function discordErrorKey(code?: string): TranslationKey | undefined {
  return code && Object.hasOwn(errors, code) ? errors[code] : undefined;
}
