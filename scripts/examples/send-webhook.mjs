import { setTimeout as sleep } from 'node:timers/promises';

// Standalone Node.js sender for a trusted, server-configured OVERDRIVE endpoint.
// Reuse the original event ID and payload even if the first response was lost.
const transient = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
]);

function retryDelay(attempt, retryAfter) {
  if (attempt >= 2) return null;
  let wait = 0;
  if (retryAfter != null) {
    if (/^\d+(?:\.\d+)?$/.test(retryAfter)) wait = Math.ceil(Number(retryAfter) * 1000);
    else if (/ GMT$/.test(retryAfter)) wait = Date.parse(retryAfter) - Date.now();
    else return null;
  }
  // Never retry sooner than instructed. Leave longer waits to the caller.
  return Number.isFinite(wait) && wait <= 2000 ? Math.max(250 * 2 ** attempt, wait) : null;
}

export async function sendWebhook({ url, token, eventId, body, signal, fetchImpl = fetch }) {
  let target;
  try { target = new URL(url); } catch { throw Error('WEBHOOK_INVALID_URL'); }
  const local = target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  if ((!local && target.protocol !== 'https:') || target.username || target.password || target.hash)
    throw Error('WEBHOOK_INVALID_URL');
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error('WEBHOOK_INVALID_TOKEN');
  if (typeof eventId !== 'string' || !/^[!-~]{1,128}$/.test(eventId) || eventId.includes(','))
    throw Error('WEBHOOK_INVALID_EVENT_ID');
  let payload;
  try { payload = JSON.stringify(body); } catch { throw Error('WEBHOOK_INVALID_BODY'); }
  if (!payload || !['{', '['].includes(payload[0]) || Buffer.byteLength(payload) > 128_000)
    throw Error('WEBHOOK_INVALID_BODY');

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw Error('WEBHOOK_CANCELLED');
    const timeout = AbortSignal.timeout(5000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response, receipt;
    try {
      response = await fetchImpl(target.href, {
        method: 'POST', redirect: 'error', signal: deadline, body: payload,
        headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': eventId, 'Content-Type': 'application/json' },
      });
      if (response.status === 202) receipt = await response.json();
      else await response.body?.cancel().catch(() => {});
    } catch (error) {
      if (signal?.aborted) throw Error('WEBHOOK_CANCELLED');
      if (!timeout.aborted && !transient.has(error?.code ?? error?.cause?.code))
        throw Error(response?.status === 202 ? 'WEBHOOK_INVALID_RESPONSE' : 'WEBHOOK_REQUEST_FAILED');
      response = undefined;
    }
    if (response?.status === 202) {
      if (typeof receipt?.runId !== 'string' || !receipt.runId.trim()) throw Error('WEBHOOK_INVALID_RESPONSE');
      return { runId: receipt.runId, duplicate: receipt.duplicate === true };
    }
    const retryable = !response || [429, 502, 503, 504].includes(response.status);
    const delay = retryable ? retryDelay(attempt, response?.headers?.get?.('retry-after')) : null;
    if (delay === null) throw Error(response ? 'WEBHOOK_HTTP_' + response.status : 'WEBHOOK_REQUEST_FAILED');
    try { await sleep(delay, undefined, { signal }); }
    catch { throw Error('WEBHOOK_CANCELLED'); }
  }
}
