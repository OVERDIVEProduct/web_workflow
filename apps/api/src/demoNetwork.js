import { isIP } from 'node:net';
import { publicHttpFetch, validatePublicUrl } from '../../worker/src/publicHttp.js';
import { hasDiscordWebhook, sensitiveHeader, sensitiveKey } from '../../../packages/shared/src/boardTransferUrl.js';
import { MAX_DISCORD_MESSAGES, neutralizeDiscordBroadcast } from '../../../packages/shared/src/discordMessage.js';
import { demoStationsUrl } from '../../../packages/shared/src/demoSample.js';

const webhook = /^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/([0-9]{15,22})\/[A-Za-z0-9._-]{32,200}$/;
const maxBytes = 2 * 1024 * 1024;

export class DemoExecutionError extends Error {}
export function demoError(code = 'DEMO_INVALID', status = 400) {
  return Object.assign(new DemoExecutionError(code), { code, status });
}

const credential = name => sensitiveKey.test(name) || sensitiveHeader.test(name) ||
  /(?:^|[-_])(?:key|auth|signature|sig|token|session(?:id)?)(?:$|[-_])/i.test(name);

function publicTarget(value) {
  try {
    if (typeof value !== 'string' || value.length > 4096 || /[\s\\#]/.test(value)) throw Error();
    const url = new URL(value);
    validatePublicUrl(url);
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.port || !host.includes('.') || isIP(host) || host.length > 253 ||
        host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) ||
        /\.(?:internal|lan|home|home\.arpa|localdomain)$/.test(host) ||
        hasDiscordWebhook(decodeURIComponent(url.href)) ||
        (/(?:^|\.)discord(?:app)?\.com$/.test(host) && /\/webhooks(?:\/|$)/i.test(decodeURIComponent(url.pathname))) ||
        [...url.searchParams.keys()].some(credential)) throw Error();
    return url;
  } catch {
    throw demoError('DEMO_HTTP_URL');
  }
}

function checkHeader(name, value) {
  if (typeof name !== 'string' || name.length > 64 || credential(name) ||
      !/^(?:accept|accept-language|content-type|x-[a-z0-9-]+)$/i.test(name) ||
      /(?:auth|forward|proxy|host|original|override|rewrite|real-ip|method|client-ip|remote|scheme|redirect|url|cookie)/i.test(name) ||
      typeof value !== 'string' || value.length > 1024 || /[^\x20-\x7e]/.test(value) ||
      hasDiscordWebhook(value) || /\b(?:bearer|basic)\s+\S+/i.test(value)) throw demoError('DEMO_HTTP_HEADERS');
}

function rows(config) {
  return Array.isArray(config) ? config.filter(row => row.enabled !== false && row.name).map(row => [row.name, row.value]) :
    Object.entries(config || {});
}

export function checkHttp(node, privateInput) {
  const config = node.data.config;
  if (String(config.method || 'GET').toUpperCase() !== 'GET' || config.bodyEnabled) throw demoError('DEMO_HTTP_METHOD');
  const dynamic = config.urlMode === 'expression' || (config.urlMode !== 'fixed' && config.url?.includes('{{'));
  const target = dynamic ? null : publicTarget(config.url);
  const query = rows(config.query);
  const headers = rows(config.headers);
  if (query.some(([key]) => credential(key))) throw demoError('DEMO_HTTP_KEY');
  for (const [name, value] of headers) {
    // The transport checks the rendered value again. An expression may refer
    // to a non-ASCII field while still producing a valid ASCII header.
    checkHeader(name, typeof value === 'string' && value.includes('{{') ? '' : value);
  }
  if (privateInput !== undefined) {
    if (!privateInput || !target || privateInput.origin !== target.origin ||
        !['Authorization', 'X-API-Key'].includes(privateInput.header) ||
        typeof privateInput.apiKey !== 'string' || !/^[\x20-\x7e]{1,1024}$/.test(privateInput.apiKey) ||
        !privateInput.apiKey.trim() || hasDiscordWebhook(privateInput.apiKey)) throw demoError('DEMO_HTTP_KEY');
  }
}

// Count bytes after the transport's streaming decompression, even without
// Content-Length. Abandon the connection as soon as a limit is exceeded.
async function readResponse(response, remaining) {
  if (Number(response.headers.get('content-length')) > remaining) {
    await response.body?.cancel().catch(() => {});
    throw demoError('DEMO_SIZE', 413);
  }
  const chunks = [];
  let bytes = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > remaining) throw demoError('DEMO_SIZE', 413);
      chunks.push(chunk);
    }
  }
  return { bytes, content: new TextDecoder().decode(Buffer.concat(chunks, bytes)) };
}

// This fixture deliberately contains both passing and filtered-out records.
const sampleData = JSON.stringify([7, 14, 1, 19, 23, 6, 12, 9, 4, 15, 22, 16, 8, 5, 17].map((bikes, i) => ({
  sno: String(900000001 + i), sna: 'YouBike2.0_示範站 ' + (i + 1), sarea: '大安區', act: '1',
  available_rent_bikes: bikes, available_return_bikes: 30 - bikes, capacity: 30,
})));

function stationData(value) {
  if (!Array.isArray(value) || !value.length || !value.some(row => Number.isFinite(row?.available_rent_bikes)))
    throw demoError('DEMO_HTTP_RESPONSE');
  return JSON.stringify(value.map(({ sno, sna, sarea, act, available_rent_bikes, available_return_bikes, capacity }) =>
    ({ sno, sna, sarea, act, available_rent_bikes, available_return_bikes, capacity })));
}

// Only this server-side transport sees the optional key. Never copy response
// headers, upstream status text or credential echoes into workflow items.
export function createDemoHttp({ request = publicHttpFetch, sample, compact, stationId }) {
  let remaining = maxBytes;
  let calls = 0;
  return async function get({ nodeId, url, method, headers }, key, signal) {
    const target = publicTarget(url);
    if (method !== 'GET') throw demoError('DEMO_HTTP_METHOD');
    if (++calls > 5) throw demoError('DEMO_LIMIT', 429);
    if (Object.keys(headers).length > 12 || JSON.stringify(headers).length > 4096) throw demoError('DEMO_HTTP_HEADERS');
    for (const [name, value] of Object.entries(headers)) checkHeader(name, value);
    if (key) {
      if (key.origin !== target.origin) throw demoError('DEMO_HTTP_KEY');
      headers[key.header] = key.apiKey;
    }
    const starter = nodeId === stationId && target.href === demoStationsUrl && !Object.keys(headers).length;
    if (sample) {
      if (!starter) throw demoError();
      return { status: 200, type: 'application/json', content: sampleData };
    }
    try {
      const response = await request(target, { method, headers, signal, redirect: 'manual' });
      const { status } = response;
      // The engine reports HTTP failures by status. Never follow redirects
      // or forward their Location, body or other upstream diagnostics.
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return { status, type: '', content: '' };
      }
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
      const { bytes, content } = await readResponse(response, remaining);
      remaining -= bytes;
      if (!content && starter) throw demoError('DEMO_HTTP_RESPONSE');
      if (!content) return { status, type: '', content: '' };
      if (!/^(?:application\/(?:json|[a-z0-9.-]+\+json|octet-stream)|text\/(?:plain|json)|)$/.test(type))
        throw demoError('DEMO_HTTP_RESPONSE');
      let value;
      try { value = JSON.parse(content); }
      catch { if (type !== 'text/plain') throw demoError('DEMO_HTTP_RESPONSE'); }
      const normalized = value === undefined ? content : JSON.stringify(value);
      if (key) {
        const secret = key.apiKey.trim().replace(/^(?:Bearer|Basic)\s+/i, '');
        if (normalized.includes(secret) || normalized.includes(encodeURIComponent(secret)) ||
            normalized.includes(JSON.stringify(secret).slice(1, -1))) throw demoError('DEMO_HTTP_KEY');
      }
      if (hasDiscordWebhook(normalized)) throw demoError('DEMO_HTTP_RESPONSE');
      return { status, type, content: starter && compact ? stationData(value) : content };
    } catch (error) {
      if (error instanceof DemoExecutionError) throw error;
      throw demoError(error?.message === 'Blocked non-public HTTP destination' ? 'DEMO_HTTP_URL' : 'DEMO_HTTP_NETWORK');
    }
  };
}

// Limit verification and delivery across rooms. Never retain a webhook token.
const discordRequests = new Map();
export function checkDiscordUrl(url) {
  const id = typeof url === 'string' && webhook.exec(url)?.[1];
  if (!id) throw demoError('DEMO_DISCORD_URL');
  return id;
}

// Reserve both limits synchronously. Another room may start while a POST is in flight.
function reserveDiscordRequests(id, ip, count) {
  const now = Date.now();
  for (const [key, entry] of discordRequests) if (now >= entry.until) discordRequests.delete(key);
  const keys = ['id:' + id, 'ip:' + ip];
  const entries = keys.map(key => discordRequests.get(key) ?? { count: 0, until: now + 60_000 });
  if (discordRequests.size + keys.filter(key => !discordRequests.has(key)).length > 4096 ||
      entries.some(entry => entry.count + count > 5)) throw demoError('DEMO_DISCORD_QUOTA', 429);
  entries.forEach((entry, i) => {
    entry.count += count;
    discordRequests.set(keys[i], entry);
  });
  return entries;
}

function discordBody(payload) {
  const message = { allowed_mentions: { parse: [] }, content: payload.content, embeds: payload.embeds };
  const body = JSON.stringify(message, (_, v) => typeof v === 'string' ? neutralizeDiscordBroadcast(v) : v);
  if (/<@|@everyone|@here/i.test(body) || hasDiscordWebhook(body)) throw demoError('DEMO_DISCORD_LIMIT');
  return body;
}

export async function sendDemoDiscord(url, { request = publicHttpFetch, signal, ip }, messages) {
  const id = checkDiscordUrl(url);
  const verify = messages === undefined;
  if (!verify && (!Array.isArray(messages) || !messages.length || messages.length > MAX_DISCORD_MESSAGES)) {
    throw demoError('DEMO_DISCORD_LIMIT');
  }
  // Validate even the last message before spending quota or sending the first.
  const bodies = verify ? [undefined] : messages.map(discordBody);
  const target = new URL(url);
  if (!verify) target.searchParams.set('wait', 'true');
  const reservations = reserveDiscordRequests(id, ip, bodies.length);
  let attempted = 0;
  let sent = 0;
  try {
    for (const body of bodies) {
      signal?.throwIfAborted();
      attempted++;
      const response = await request(target, {
        method: verify ? 'GET' : 'POST', signal, redirect: 'manual',
        headers: { 'content-type': 'application/json', 'user-agent': 'OVERDRIVE/1.0' }, body,
      });
      if (verify && response.status === 200) {
        const data = JSON.parse((await readResponse(response, 65_536)).content);
        if (data.type !== 1 || data.id !== id || !data.channel_id) throw demoError('DEMO_DISCORD_URL');
      } else {
        await response.body?.cancel().catch(() => {});
        if (response.status === 429) throw demoError('DEMO_DISCORD_RATE_LIMIT', 429);
        if (response.status !== 200) throw demoError('DEMO_DISCORD_URL');
        sent++;
      }
    }
    return { ok: true };
  } catch (error) {
    if (sent) throw demoError('DEMO_DISCORD_PARTIAL');
    if (error instanceof DemoExecutionError && error.code === 'DEMO_DISCORD_RATE_LIMIT') throw error;
    throw demoError('DEMO_DISCORD_URL');
  } finally {
    // An ambiguous request still counts. Only release unattempted messages.
    for (const entry of reservations) entry.count -= bodies.length - attempted;
  }
}
