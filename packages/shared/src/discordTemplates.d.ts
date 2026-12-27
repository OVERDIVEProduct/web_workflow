import type { DiscordConfig } from './discordMessage.js';

export type DiscordTemplateKey = 'live' | 'commute' | 'highOrder' | 'stock' | 'signup' | 'incident';
type DiscordTemplate = Pick<DiscordConfig, 'title' | 'content' | 'color' | 'showRank' | 'showTime' | 'combine' | 'format'>;
export const discordTemplates: Readonly<Record<DiscordTemplateKey, Readonly<DiscordTemplate>>>;
