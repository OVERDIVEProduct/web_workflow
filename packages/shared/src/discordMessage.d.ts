export type DiscordConfig = {
  connectionId: string;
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
export function containsDiscordWebhook(value: string): boolean;
export function validateDiscordConfig(config: unknown): string | null;
export function buildDiscordMessages(config: Partial<DiscordConfig>, items: readonly { json: object }[], options?: { now?: Date }): DiscordMessage[];
