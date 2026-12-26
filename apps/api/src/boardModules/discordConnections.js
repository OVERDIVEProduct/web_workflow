import { isMemberSession } from '../accountSessions.js';
import { readJsonBody } from '../readJsonBody.js';
import { isAllowedOrigin, requiresOrigin } from '../security/requestOrigin.js';
import { publicHttpFetch } from '../../../worker/src/publicHttp.js';
import { isBoardId } from './mysqlBoardRepository.js';
import { createDiscordVault, DiscordError } from './discordVault.js';

const webhook = /^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/([0-9]{15,22})\/[A-Za-z0-9._-]{32,200}$/;
const reject = (code, status) => { throw new DiscordError(code, status); };

async function discordRequest(request, address, payload, signal) {
  const sending = payload !== undefined;
  const failure = sending ? 'DISCORD_SEND_FAILED' : 'DISCORD_VERIFY_FAILED';
  const match = webhook.exec(address);
  if (!match) reject('DISCORD_INVALID_URL');
  try {
    // Only this exact Discord endpoint, with fixed headers. publicHttpFetch never follows redirects.
    const target = new URL(address);
    if (sending) target.searchParams.set('wait', 'true');
    const timeout = AbortSignal.timeout(10_000);
    const response = await request(target, {
      method: sending ? 'POST' : 'GET',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { 'content-type': 'application/json', 'user-agent': 'OVERDRIVE/1.0' },
      body: sending ? JSON.stringify({ ...payload, allowed_mentions: { parse: [] } }) : undefined,
    });
    // Discord may return the full webhook (including its token). Never relay/log that response.
    if (sending || response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 429) reject('DISCORD_RATE_LIMIT', 429);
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
      if (input.action === 'delete') {
        await account.remove(input.id);
        return json(res, 200, { ok: true });
      }
      if (!['create', 'test'].includes(input.action)) reject('INVALID_REQUEST');
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (input.action === 'create' && (!name || name.length > 50 || /[\p{Cc}]|https?:|webhooks\//iu.test(name)))
        reject('DISCORD_INVALID_NAME');
      const url = typeof input.url === 'string' ? input.url.trim() : '';
      const webhookName = await discordRequest(request, url);
      if (input.action === 'test') return json(res, 200, { ok: true, webhookName });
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
      const id = node.data.config.connectionId;
      if (!id) reject('DISCORD_NO_CONNECTION');
      if (!connections.some(item => item.id === id)) reject('DISCORD_CONNECTION_NOT_FOUND');
    }
  }

  function sender(user, boardId, check) {
    return async (id, payload, signal) => {
      try {
        // Resolve on every delivery so revocation takes effect during long runs too.
        if (!check || signal?.aborted || !await canSend(user, boardId)) reject('DISCORD_FORBIDDEN', 403);
        const address = await (await vault.forAccount(user.id)).resolve(id);
        if (!await check() || signal?.aborted) reject('DISCORD_FORBIDDEN', 403);
        await discordRequest(request, address, payload, signal);
      } catch (error) {
        if (error instanceof DiscordError) throw error;
        reject('DISCORD_UNAVAILABLE', 503);
      }
    };
  }
  return { handle, sender, verifyActivation };
}
