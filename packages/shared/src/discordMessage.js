import { parseExpressionPath } from './expression.js';

// Both the node preview and Worker use this renderer. No credentials or I/O here.
export const defaultDiscordConfig = Object.freeze({
  connectionId: '',
  memberIds: Object.freeze([]),
  mentionMode: 'none',
  format: 'embed',
  title: '大安區 YouBike 即時排行',
  content: '{{$json.站點}}　可借 {{$json.可借車輛}} 輛，空位 {{$json.可還車位}} 個',
  combine: true,
  imageUrl: '',
  color: '#EDE186',
  showRank: true,
  showTime: true,
});

export const MAX_DISCORD_MESSAGES = 5;
export const MAX_DISCORD_MEMBERS = 20;
const connectionId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// Board data contains only opaque references. A Discord user ID, name or
// expression is never a valid notification target in a graph.
export function validDiscordMemberIds(ids) {
  return Array.isArray(ids) && ids.length <= MAX_DISCORD_MEMBERS &&
    new Set(ids).size === ids.length &&
    ids.every(id => typeof id === 'string' && connectionId.test(id));
}

// Older boards only stored memberIds. Never infer a channel-wide mention.
export function getDiscordMentionMode(config) {
  return config.mentionMode ?? (config.memberIds?.length ? 'members' : 'none');
}

export function validDiscordAudience(config) {
  const { memberIds = [] } = config;
  const mode = getDiscordMentionMode(config);
  return config.mentionMode !== null && ['none', 'members', 'everyone', 'here'].includes(mode) &&
    validDiscordMemberIds(memberIds) && (mode === 'members' || !memberIds.length);
}

export function isDiscordBroadcast(mode) {
  return mode === 'everyone' || mode === 'here';
}

// Discord authorizes @here and @everyone together. Neutralize both tokens
// after rendering so even a token assembled from multiple fields is inert.
export function neutralizeDiscordBroadcast(text) {
  return text.replace(/@[a-z\p{Cf}\p{Cc}]+/giu, word =>
    /^@(here|everyone)/i.test(word.replace(/[\p{Cf}\p{Cc}]/gu, '')) ? '＠' + word.slice(1) : word);
}

export function containsDiscordWebhook(value) {
  return /\/api\/(?:v\d+\/)?webhooks\//i.test(value);
}

function checkText(text, maxLength) {
  if (text.length > maxLength) throw Error('DISCORD_MESSAGE_TOO_LONG');
  if (containsDiscordWebhook(text)) throw Error('DISCORD_UNSAFE_CONTENT');
}

// Only scalar fields of the current input item are available. Accept Chinese
// dot notation as well as the editor's quoted bracket notation, e.g. ["站點"].
function template(text, maxLength) {
  checkText(text, maxLength);
  // Quoted keys inserted by the field picker may contain literal braces.
  const parts = text.split(/(\{\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}\})/);
  const fields = parts.map((part, i) => {
    if (i % 2 === 0) {
      if (part.includes('{{') || part.includes('}}')) throw Error('DISCORD_INVALID_TEMPLATE');
      return part;
    }
    const ref = part.slice(2, -2).trim();
    if (!ref.startsWith('$json.') && !ref.startsWith('$json[')) throw Error('DISCORD_INVALID_TEMPLATE');
    const path = ref.slice(5).replace(/"(?:[^"\\]|\\.)*"|\.([\p{L}_$][\p{L}\p{N}\p{M}_$]*)/gu,
      (token, key) => key ? '[' + JSON.stringify(key) + ']' : token);
    try { return parseExpressionPath(path); }
    catch { throw Error('DISCORD_INVALID_TEMPLATE'); }
  });
  return json => {
    let result = '';
    for (const field of fields) {
      if (typeof field === 'string') result += field;
      else {
        let value = json;
        for (const key of field) {
          if (!value || typeof value !== 'object' || !Object.hasOwn(value, key) ||
              (typeof key === 'number' && !Array.isArray(value))) throw Error('DISCORD_MISSING_FIELD');
          value = value[key];
        }
        if (!['string', 'number', 'boolean'].includes(typeof value)) throw Error('DISCORD_MISSING_FIELD');
        result += String(value);
      }
      if (result.length > maxLength) throw Error('DISCORD_MESSAGE_TOO_LONG');
    }
    checkText(result, maxLength);
    return result.trim();
  };
}

function prepare(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      Object.keys(config).some(key => !Object.hasOwn(defaultDiscordConfig, key) ||
        typeof config[key] !== typeof defaultDiscordConfig[key])) throw Error('DISCORD_INVALID_CONFIG');
  const settings = { ...defaultDiscordConfig, ...config, mentionMode: getDiscordMentionMode(config) };
  if (!validDiscordAudience(config) ||
      (settings.connectionId && !connectionId.test(settings.connectionId)) ||
      !['text', 'embed'].includes(settings.format)) throw Error('DISCORD_INVALID_CONFIG');
  if (isDiscordBroadcast(settings.mentionMode)) settings.combine = true;
  if (!settings.content.trim()) throw Error('DISCORD_EMPTY_MESSAGE');
  if (!/^#[0-9a-f]{6}$/i.test(settings.color)) throw Error('DISCORD_INVALID_COLOR');
  if (settings.imageUrl) {
    try {
      const url = new URL(settings.imageUrl);
      if (settings.imageUrl.length > 2048 || !/^https:\/\/[^/]/i.test(settings.imageUrl) || url.username || url.password ||
          containsDiscordWebhook(settings.imageUrl) || containsDiscordWebhook(url.href) || /[{}\\\s]/.test(settings.imageUrl)) throw Error();
    } catch { throw Error('DISCORD_INVALID_IMAGE'); }
  }
  return { settings, title: template(settings.title, 256), content: template(settings.content, 4096) };
}

export function validateDiscordConfig(config) {
  try { prepare(config); return null; }
  catch (error) { return error.message; }
}

// Validate the entire batch before the first irreversible send. Limits:
// https://docs.discord.com/developers/resources/message#embed-limits
export function buildDiscordMessages(config, items, { now = new Date() } = {}) {
  if (!items.length) return [];
  const { settings, title, content } = prepare(config);
  const broadcast = isDiscordBroadcast(settings.mentionMode);
  const render = broadcast ? neutralizeDiscordBroadcast : text => text;
  if (!settings.combine && items.length > MAX_DISCORD_MESSAGES) throw Error('DISCORD_ITEM_LIMIT');
  const messages = [];
  let body = '';
  for (const [index, item] of items.entries()) {
    const line = render(content(item.json));
    if (!line) throw Error('DISCORD_EMPTY_MESSAGE');
    const rank = settings.showRank ? (['🥇', '🥈', '🥉'][index] ?? (index + 1) + '.') + ' ' : '';
    body += (body ? '\n' : '') + rank + line;
    if (body.length > 4096) throw Error('DISCORD_MESSAGE_TOO_LONG');
    if (settings.combine && index !== items.length - 1) continue;

    const heading = render(title(settings.combine ? items[0].json : item.json));
    const payload = { allowed_mentions: { parse: [] } };
    if (settings.format === 'text') {
      const time = settings.showTime ? '<t:' + Math.floor(now.getTime() / 1000) + ':t>' : '';
      payload.content = [heading, body, time].filter(Boolean).join('\n');
      // Only the API may resolve the ID. Reserve space for each <@...> and
      // separator at maximum ID length so an oversized batch fails before send.
      const prefixSize = broadcast ? settings.mentionMode.length + 2 : 24 * settings.memberIds.length;
      checkText(payload.content, 2000 - prefixSize);
    } else {
      const embed = { description: body, color: Number.parseInt(settings.color.slice(1), 16) };
      if (heading) embed.title = heading;
      if (settings.showTime) embed.timestamp = now.toISOString();
      if (settings.imageUrl) embed.image = { url: settings.imageUrl };
      payload.embeds = [embed];
    }
    messages.push(payload);
    body = '';
  }
  return messages;
}
