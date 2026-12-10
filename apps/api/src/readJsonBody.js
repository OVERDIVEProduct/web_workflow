// Read bytes before decoding: network chunks can split a UTF-8 code point.
// Keep byte budgets identical to the wire format used by the frontend.
export async function readJsonBody(request, limit, {
  tooLarge = 'Request body is too large', invalid = 'Invalid JSON', empty = '{}',
} = {}) {
  const chunks = [];
  let size = 0;
  const parts = typeof request.iterator === 'function'
    ? request.iterator({ destroyOnReturn: false }) : request;
  for await (const part of parts) {
    const bytes = Buffer.isBuffer(part) ? part : Buffer.from(part);
    size += bytes.length;
    if (size > limit) {
      // Allow HTTP 413 to reach the caller; do not buffer the remainder.
      request.resume?.();
      throw Object.assign(new Error(tooLarge), { status: 413, code: 'REQUEST_TOO_LARGE' });
    }
    chunks.push(bytes);
  }
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    return JSON.parse(raw || empty);
  } catch {
    throw Object.assign(new Error(invalid), { status: 400 });
  }
}
