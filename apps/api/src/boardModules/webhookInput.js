import { createHash, timingSafeEqual } from 'node:crypto';
import { readJsonBody } from '../readJsonBody.js';

export function rejectTrigger(status, code) {
  throw Object.assign(new Error(code), { status, code });
}

export const digest = value => createHash('sha256').update(value).digest('hex');

export function webhookCredential(headers) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(headers.authorization ?? '')?.[1];
  if (!token) rejectTrigger(401, 'WEBHOOK_UNAUTHORIZED');
  return digest(token);
}

export function checkWebhook(state, path, hash, method) {
  const expected = state?.credentials?.find(c => c.id === state.credentialId)?.tokenHash ?? state?.tokenHash;
  if (!expected || state.enabled === false || (state.path ?? state.id) !== path) rejectTrigger(404, 'WEBHOOK_DISABLED');
  if (!timingSafeEqual(Buffer.from(hash), Buffer.from(expected))) rejectTrigger(401, 'WEBHOOK_UNAUTHORIZED');
  if (state.method !== method) rejectTrigger(405, 'WEBHOOK_METHOD');
}

// Auth and infrastructure metadata never enter the graph, node previews or
// shared run results. Only application headers and selected standard fields do.
const privateField = /authorization|cookie|api[-_]?key|token|secret|password|signature|credential|session|forwarded|real-ip|private[-_]?key|^x-auth/i;
const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
function verifyKeys(value, depth = 0) {
  if (!value || typeof value !== 'object') return;
  if (depth > 32) rejectTrigger(400, 'WEBHOOK_INVALID_BODY');
  for (const [key, child] of Object.entries(value)) {
    if (unsafe.has(key)) rejectTrigger(400, 'WEBHOOK_INVALID_BODY');
    verifyKeys(child, depth + 1);
  }
}

export async function readWebhookEvent(req, url) {
  let body = null;
  if (req.method === 'POST') {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) rejectTrigger(415, 'WEBHOOK_JSON_REQUIRED');
    body = await readJsonBody(req, 128_000, { empty: ' ' });
    if (!body || typeof body !== 'object') rejectTrigger(400, 'WEBHOOK_INVALID_BODY');
    verifyKeys(body);
  } else if (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0) {
    rejectTrigger(400, 'WEBHOOK_INVALID_BODY');
  }
  const query = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (unsafe.has(key) || privateField.test(key)) continue;
    if (!Object.hasOwn(query, key)) query[key] = value;
    else if (Array.isArray(query[key])) query[key].push(value);
    else query[key] = [query[key], value];
  }
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([key]) =>
    (key.startsWith('x-') || ['content-type', 'accept', 'user-agent'].includes(key)) && !privateField.test(key)));
  return { method: req.method, body, query, headers, receivedAt: new Date().toISOString() };
}
