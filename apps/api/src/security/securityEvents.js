import { createHmac, randomBytes } from 'node:crypto';

export function createSecurityEvents({ write = line => process.stderr.write(`${line}\n`), now = Date.now, secret = randomBytes(32) } = {}) {
  let window = 0, count = 0, suppressed = 0;
  const identify = value => createHmac('sha256', secret).update(String(value)).digest('hex').slice(0, 24);
  return ({ operation, outcome, reason, ip, account, status, retryAfter }) => {
    if (!['login', 'register'].includes(operation) || !['success', 'failure', 'limited'].includes(outcome)) return;
    const time = now();
    if (Math.floor(time / 60000) !== window) {
      if (suppressed) write(JSON.stringify({ time, event: 'auth.events_suppressed', count: suppressed }));
      window = Math.floor(time / 60000); count = 0; suppressed = 0;
    }
    if (++count > 300) { suppressed++; return; }
    write(JSON.stringify({ time, event: 'auth.attempt', operation, outcome,
      sourceId: identify(ip), ...(account ? { accountId: identify(account) } : {}),
      ...(['account', 'ip', 'capacity', 'busy'].includes(reason) ? { reason } : {}),
      ...(Number.isInteger(status) ? { status } : {}),
      ...(Number.isFinite(retryAfter) ? { retryAfter } : {}) }));
  };
}
