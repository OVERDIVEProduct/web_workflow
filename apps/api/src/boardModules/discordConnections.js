import { isMemberSession } from '../accountSessions.js';
import { readJsonBody } from '../readJsonBody.js';
import { isAllowedOrigin, requiresOrigin } from '../security/requestOrigin.js';
import { publicHttpFetch } from '../../../worker/src/publicHttp.js';
import { retryDelay } from '../../../worker/src/nodes/httpRequest/webhookRetry.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { isBoardId } from './mysqlBoardRepository.js';
import { createDiscordVault, DiscordError } from './discordVault.js';
import { validDiscordAudience, isDiscordBroadcast, neutralizeDiscordBroadcast } from '../../../../packages/shared/src/discordMessage.js';

const webhook = /^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/([0-9]{15,22})\/[A-Za-z0-9._-]{32,200}$/;
const reject = (code, status) => { throw new DiscordError(code, status); };

// Construct the Discord allowlist here, never from an upstream payload.
function notification(payload, userIds, mode) {
  const message = { allowed_mentions: { parse: [] } };
  if (payload.embeds) message.embeds = payload.embeds;
  if (payload.content) message.content = payload.content;
  if (isDiscordBroadcast(mode)) {
    // Discord groups @here and @everyone together. Supply one approved token
    // in plain content, even for embeds, and keep the rest of the message inert.
    message.allowed_mentions.parse = ['everyone'];
    const body = message.content ? '\n' + neutralizeDiscordBroadcast(message.content) : '';
    message.content = '@' + mode + body;
  } else if (userIds.length) {
    message.allowed_mentions.users = userIds;
    const prefix = userIds.map(id => '<@' + id + '>').join(' ');
    message.content = message.content ? prefix + '\n' + message.content : prefix;
  }
  if (message.content?.length > 2000) reject('DISCORD_MESSAGE_TOO_LONG');
  return message;
}

async function discordRequest(request, address, payload, signal) {
  const sending = payload !== undefined;
  const failure = sending ? 'DISCORD_SEND_FAILED' : 'DISCORD_VERIFY_FAILED';
  const match = webhook.exec(address);
  if (!match) reject('DISCORD_INVALID_URL');
  try {
    // Only this exact Discord endpoint, with fixed headers. publicHttpFetch never follows redirects.
    const target = new URL(address);
    if (sending) target.searchParams.set('wait', 'true');
    const response = await request(target, {
      method: sending ? 'POST' : 'GET',
      signal: signal ?? AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', 'user-agent': 'OVERDRIVE/1.0' },
      body: sending ? JSON.stringify(payload) : undefined,
    });
    // Discord may return the full webhook (including its token). Never relay/log that response.
    if (sending || response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 429) {
        const error = new DiscordError('DISCORD_RATE_LIMIT', 429);
        error.retryAfter = response.headers?.get?.('retry-after');
        throw error;
      }
      if (response.status !== 200) reject(failure, 400);
      return;
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 65536) reject(failure);
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data.type !== 1 || data.id !== match[1] || !data.channel_id) reject(failure);
    return typeof data.name === 'string' && !data.name.includes('/') ? data.name.slice(0, 80) : '';
  } catch (error) {
    if (error instanceof DiscordError) throw error;
    // Never retry an ambiguous POST. Its message might already have been delivered.
    reject(failure);
  }
}

export function createDiscordConnections({ pool, acl, origins, json, vault = createDiscordVault(pool), request = publicHttpFetch }) {
  async function canSend(user, boardId) {
    if (!isMemberSession(user)) return false;
    const actor = { boardId, userId: user.id, email: user.email };
    return ['owner', 'editor'].includes(await acl.getBoardRole(pool, actor)) &&
      await acl.authorizeBoard(pool, { ...actor, action: 'workflow:execute' });
  }

  async function handle(req, res, boardId) {
    try {
      res.setHeader?.('Cache-Control', 'no-store');
      if (!isBoardId(boardId)) reject('DISCORD_FORBIDDEN', 404);
      if (!['GET', 'POST'].includes(req.method)) reject('METHOD_NOT_ALLOWED', 405);
      if ((requiresOrigin(req, '') || req.headers.origin !== undefined) && !isAllowedOrigin(req, origins))
        reject('CSRF_ORIGIN_DENIED', 403);
      if (req.method === 'POST' && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
        reject('JSON_REQUIRED', 415);
      const input = req.method === 'POST' ? await readJsonBody(req, 4096) : null;
      const user = await acl.getSession(pool, req);
      if (!isMemberSession(user)) reject('LOGIN_REQUIRED', 401);
      if ((req.method === 'POST' && input?.expectedAccountId !== user.id) || !await canSend(user, boardId))
        reject('DISCORD_FORBIDDEN', 403);
      const account = await vault.forAccount(user.id);
      if (req.method === 'GET') return json(res, 200, { accountId: user.id, connections: await account.list() });
      const memberAction = ['addMember', 'updateMember', 'deleteMember'].includes(input.action);
      if (memberAction || input.action === 'delete' || input.action === 'update') {
        if (typeof input.revision !== 'string' || !input.revision) reject('DISCORD_CHANGED', 409);
      }
      if (memberAction) {
        const { action, memberId, name, userId, revision } = input;
        const connection = await account.editMember(input.id, { action, memberId, name, userId, revision });
        return json(res, 200, { connection });
      }
      if (input.action === 'delete') {
        await account.remove(input.id, input.revision);
        return json(res, 200, { ok: true });
      }
      if (!['create', 'test', 'update'].includes(input.action)) reject('INVALID_REQUEST');
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (input.action !== 'test' && (!name || name.length > 50 || /[\p{Cc}]|https?:|webhooks\//iu.test(name)))
        reject('DISCORD_INVALID_NAME');
      const url = typeof input.url === 'string' ? input.url.trim() : '';
      if (input.action === 'update') {
        const changesUrl = Object.hasOwn(input, 'url');
        if (changesUrl) {
          if (input.confirmChange !== true) reject('DISCORD_CONFIRM_CHANGE', 409);
          // Check ownership before network I/O. The vault checks the version
          // again on write so an edit made during verification cannot be lost.
          const current = (await account.list()).find(entry => entry.id === input.id);
          if (!current) reject('DISCORD_CONNECTION_NOT_FOUND', 404);
          if (current.revision !== input.revision) reject('DISCORD_CHANGED', 409);
          await discordRequest(request, url);
          if (!await canSend(user, boardId)) reject('DISCORD_FORBIDDEN', 403);
        }
        const connection = await account.update(input.id, {
          name, revision: input.revision, ...(changesUrl ? { url } : {}),
        });
        return json(res, 200, { connection });
      }
      const webhookName = await discordRequest(request, url);
      if (input.action === 'test') return json(res, 200, { ok: true, webhookName });
      if (!await canSend(user, boardId)) reject('DISCORD_FORBIDDEN', 403);
      return json(res, 201, { connection: await account.add(name, url) });
    } catch (error) {
      if (error instanceof DiscordError) return json(res, error.status, { code: error.code });
      if ([400, 413].includes(error.status)) return json(res, error.status, { code: 'INVALID_REQUEST' });
      return json(res, 503, { code: 'DISCORD_UNAVAILABLE' });
    }
  }

  // Never arm an unattended trigger with another account's or a deleted connection.
  // Use the caller's transaction rather than waiting for an extra pool slot under lock.
  async function verifyActivation(db, userId, nodes) {
    const targets = nodes.filter(node => node.type === 'discord');
    if (!targets.length) return;
    const connections = await (await vault.forAccount(userId, db)).list();
    for (const node of targets) {
      const { connectionId: id, memberIds = [] } = node.data.config;
      if (!id) reject('DISCORD_NO_CONNECTION');
      const connection = connections.find(item => item.id === id);
      if (!connection) reject('DISCORD_CONNECTION_NOT_FOUND');
      if (!validDiscordAudience(node.data.config) || memberIds.some(key => !connection.members.some(member => member.id === key)))
        reject('DISCORD_MEMBER_NOT_FOUND');
    }
  }

  function sender(user, boardId, check, { webhook: fromWebhook = false, confirmBroadcast } = {}) {
    // A running workflow should never split the same connection's deliveries
    // across two destinations if the owner replaces the URL mid-run.
    const destinations = new Map();
    const broadcastHooks = new Set();
    const send = async (id, payload, signal, memberIds = [], mentionMode) => {
      if (!validDiscordAudience({ memberIds, mentionMode })) reject('DISCORD_MEMBER_NOT_FOUND');
      const broadcast = isDiscordBroadcast(mentionMode);
      if (broadcast && confirmBroadcast !== mentionMode && confirmBroadcast !== 'both') reject('DISCORD_FORBIDDEN', 403);
      const timeout = AbortSignal.timeout(10_000);
      const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        for (let attempt = 0; ; attempt++) {
          // Revocation can happen during a backoff. Resolve and authorize again.
          if (!check || deadline.aborted || !await canSend(user, boardId)) reject('DISCORD_FORBIDDEN', 403);
          const { url, userIds } = await (await vault.forAccount(user.id)).resolveDelivery(id, memberIds);
          if (destinations.has(id) && destinations.get(id) !== url) reject('DISCORD_CHANGED', 409);
          destinations.set(id, url);
          if (!await check() || deadline.aborted) reject('DISCORD_FORBIDDEN', 403);
          if (broadcast && attempt === 0) {
            // Two differently named connections can point at the same webhook.
            const hookId = webhook.exec(url)?.[1];
            if (!hookId) reject('DISCORD_INVALID_URL');
            if (broadcastHooks.has(hookId)) reject('DISCORD_BROADCAST_LIMIT');
            broadcastHooks.add(hookId);
          }
          try {
            return await discordRequest(request, url, notification(payload, userIds, mentionMode), deadline);
          } catch (error) {
            // A 429 explicitly rejected this delivery. A timeout or 5xx is ambiguous.
            if (!fromWebhook || error.code !== 'DISCORD_RATE_LIMIT') throw error;
            const delay = retryDelay(attempt, error.retryAfter);
            if (delay === null) throw error;
            await sleep(delay, undefined, { signal: deadline });
          }
        }
      } catch (error) {
        if (error instanceof DiscordError) throw error;
        if (signal?.aborted) reject('DISCORD_FORBIDDEN', 403);
        if (timeout.aborted) reject('DISCORD_SEND_FAILED');
        reject('DISCORD_UNAVAILABLE', 503);
      }
    };
    // Each message is authorized separately against the saved connection.
    return Object.assign(send, { supportsBatching: true });
  }
  return { handle, sender, verifyActivation };
}
