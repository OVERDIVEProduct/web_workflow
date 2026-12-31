import { avatarLimits } from '../../../packages/shared/src/avatarLimits.js';
import { readJsonBody } from './readJsonBody.js';
import { accountAvatarProcessor, avatarError } from './avatarProcessor.js';
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function removeAccountAvatar(pool, accountId) {
  await pool.execute('UPDATE user_accounts SET avatar_data = NULL, avatar_mime_type = NULL WHERE id = ?', [accountId]);
}

export function parseAvatarDataUrl(dataUrl) {
  const match = typeof dataUrl === 'string' && /^data:([^;,]+);base64,/.exec(dataUrl);
  if (!match || !imageTypes.has(match[1])) throw avatarError('AVATAR_UNSUPPORTED_FORMAT');
  const encoded = dataUrl.slice(match[0].length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw avatarError('AVATAR_INVALID_IMAGE');
  const image = Buffer.from(encoded, 'base64'), mime = match[1];
  if (!image.length || image.length > avatarLimits.inputBytes) throw avatarError('AVATAR_TOO_LARGE');
  if (image.toString('base64') !== encoded) throw avatarError('AVATAR_INVALID_IMAGE');
  const signature = mime === 'image/png' ? image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) :
    mime === 'image/jpeg' ? image[0] === 255 && image[1] === 216 && image[2] === 255 :
      image.length >= 12 && image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP';
  if (!signature) throw avatarError('AVATAR_INVALID_IMAGE');
  return { image, mime };
}

export async function uploadAccountAvatar({ req, res, pool, accountId, processor = accountAvatarProcessor }) {
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  req.once('aborted', abort); res.once('close', abort);
  const reply = (status, body, headers = {}) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }); res.end(JSON.stringify(body));
  };
  try {
    const result = await processor.process(accountId, async () => {
      let body;
      try { body = await readJsonBody(req, avatarLimits.requestBytes); }
      catch (error) { throw avatarError(error.status === 413 ? 'AVATAR_REQUEST_TOO_LARGE' : 'AVATAR_INVALID_IMAGE'); }
      return parseAvatarDataUrl(body?.dataUrl);
    }, controller.signal);
    if (controller.signal.aborted) return;
    await pool.execute('UPDATE user_accounts SET avatar_data = ?, avatar_mime_type = ? WHERE id = ?', [result.data, result.mime, accountId]);
    reply(200, { ok: true });
  } catch (error) {
    const statuses = { AVATAR_INVALID_IMAGE: 400, AVATAR_UNSUPPORTED_FORMAT: 415, AVATAR_ANIMATION_UNSUPPORTED: 415,
      AVATAR_TOO_LARGE: 413, AVATAR_REQUEST_TOO_LARGE: 413, AVATAR_DIMENSIONS_EXCEEDED: 413,
      AVATAR_PROCESSING_BUSY: 429, AVATAR_PROCESSING_TIMEOUT: 503, AVATAR_PROCESSING_UNAVAILABLE: 503 };
    if (!statuses[error.code]) throw error;
    reply(statuses[error.code], { code: error.code, error: 'Avatar upload could not be completed.' }, statuses[error.code] === 429 || statuses[error.code] === 503 ? { 'Retry-After': '5' } : {});
  } finally { req.off('aborted', abort); res.off('close', abort); }
}

export function sendAccountAvatar(res, avatar) {
  if (!avatar?.avatar_data || !imageTypes.has(avatar.avatar_mime_type)) return false;
  res.writeHead(200, {
    "Content-Type": avatar.avatar_mime_type,
    "Content-Length": avatar.avatar_data.length,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(avatar.avatar_data);
  return true;
}
