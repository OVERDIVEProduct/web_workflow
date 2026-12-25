import { requestPasswordReset } from '../registerAccount.js';
import { deliverPasswordReset } from './passwordReset.js';

export function createPasswordResetRequestHandler({ pool, config, resolveIp, configured, readJson, sendJson, send, record = () => {} }) {
  return async (req, res) => {
    if (!configured() || Buffer.byteLength(config.secret) < 32) return sendJson(res, 503, { code: 'PASSWORD_RESET_UNAVAILABLE' });
    let body, invalid = false;
    try { body = await readJson(req, 2048); } catch { invalid = true; }
    try {
      const result = await requestPasswordReset(pool, body, { ip: await resolveIp(req), config });
      if (result.status === 429) res.setHeader('Retry-After', String(result.body.retryAfter));
      sendJson(res, invalid && result.status === 202 ? 400 : result.status,
        invalid && result.status === 202 ? { code: 'PASSWORD_RESET_INVALID_REQUEST' } : result.body);
      if (result.delivery) void deliverPasswordReset(pool, result.delivery, send, record)
        .catch(() => record({ event: 'password_reset_delivery', outcome: 'state_unavailable' }));
    } catch {
      record({ event: 'password_reset_request', outcome: 'unavailable' });
      return sendJson(res, 503, { code: 'PASSWORD_RESET_UNAVAILABLE' });
    }
  };
}
