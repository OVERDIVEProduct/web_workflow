import { setTimeout as sleep } from "node:timers/promises";

const transientNetworkErrors = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "EAI_AGAIN"]);
const transientStatuses = new Set([429, 502, 503, 504]);

// Two retries at most. Never shorten a server's Retry-After to fit our budget.
export function retryDelay(attempt, retryAfter) {
  if (attempt >= 2) return null;
  let delay = 250 * 2 ** attempt;
  if (retryAfter != null) {
    let wait;
    if (/^\d+(?:\.\d+)?$/.test(retryAfter)) wait = Math.ceil(Number(retryAfter) * 1000);
    else if (/ GMT$/.test(retryAfter)) wait = Date.parse(retryAfter) - Date.now();
    else return null;
    if (!Number.isFinite(wait) || wait > 2000) return null;
    delay = Math.max(delay, wait);
  }
  return delay;
}

// Retry only the current read, using the HTTP node's existing timeout and
// server-provided transport (which checks access before each request).
export function webhookFetch(fetchImpl) {
  return async (url, init) => {
    const { method, signal } = init;
    if (method !== "GET" && method !== "HEAD") return fetchImpl(url, init);
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      let response;
      try {
        response = await fetchImpl(url, init);
      } catch (error) {
        const delay = retryDelay(attempt);
        if (delay === null || !transientNetworkErrors.has(error?.code ?? error?.cause?.code)) throw error;
        await sleep(delay, undefined, { signal });
        continue;
      }
      if (!transientStatuses.has(response.status)) return response;
      const delay = retryDelay(attempt, response.headers?.get?.("retry-after"));
      if (delay === null) return response;
      await response.body?.cancel().catch(() => {});
      await sleep(delay, undefined, { signal });
    }
  };
}
