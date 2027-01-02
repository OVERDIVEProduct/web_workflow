export type DiscordMentionMode = 'none' | 'members' | 'everyone' | 'here';
export type DiscordConfig = {
  connectionId: string;
  memberIds?: string[];
  mentionMode?: DiscordMentionMode;
  format: 'text' | 'embed';
  title: string;
  content: string;
  combine: boolean;
  imageUrl: string;
  color: string;
  showRank: boolean;
  showTime: boolean;
};

export type DiscordEmbed = {
  title?: string;
  description: string;
  color: number;
  timestamp?: string;
  image?: { url: string };
};
export type DiscordMessage = {
  allowed_mentions: { parse: [] };
  content?: string;
  embeds?: [DiscordEmbed];
};
export const defaultDiscordConfig: Readonly<DiscordConfig>;
export const MAX_DISCORD_MESSAGES: number;
export const MAX_DISCORD_MEMBERS: number;
export function validDiscordMemberIds(ids: unknown): ids is string[];
export function getDiscordMentionMode(config: { mentionMode?: unknown; memberIds?: unknown } | Record<string, unknown>): DiscordMentionMode;
export function validDiscordAudience(config: Partial<DiscordConfig>): boolean;
export function isDiscordBroadcast(mode: unknown): mode is 'everyone' | 'here';
export function includeDiscordAudience(config: Partial<DiscordConfig>, index: number): boolean;
export function neutralizeDiscordBroadcast(text: string): string;
export function containsDiscordWebhook(value: string): boolean;
export function validateDiscordConfig(config: unknown): string | null;
export function buildDiscordMessages(config: Partial<DiscordConfig>, items: readonly { json: object }[], options?: { now?: Date; allowSplit?: boolean }): DiscordMessage[];
