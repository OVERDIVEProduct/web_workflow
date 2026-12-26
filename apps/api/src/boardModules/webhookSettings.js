import { randomBytes, randomUUID } from 'node:crypto';
import { TRIGGER_MODULE } from './triggerState.js';
import { digest, rejectTrigger } from './webhookInput.js';

export function describeTrigger(boardId, state) {
  if (!state) return { enabled: false };
  const { enabled, id, triggerId, type, method, path, events, credentialId, credentials } = state;
  return {
    enabled, activationId: id, triggerId, type, method, path, events, credentialId,
    webhookPath: path && '/api/webhooks/' + boardId + '/' + path,
    credentials: credentials.map(({ id, name }) => ({ id, name })),
  };
}

export function requestedPath(value) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(value))
    rejectTrigger(400, 'WEBHOOK_INVALID_PATH');
  return value;
}

// Only a new reservation scans the private modules. Deliveries locate the
// record by the board ID and module type, without a global route lookup.
export async function assertAvailablePath(db, boardId, path) {
  const [rows] = await db.execute(
    "SELECT 1 FROM board_modules WHERE module_type=? AND board_id<>? AND " +
    "COALESCE(data_json->>'$.path',data_json->>'$.id')=? LIMIT 1",
    [TRIGGER_MODULE, boardId, path]);
  if (rows.length) rejectTrigger(409, 'WEBHOOK_PATH_TAKEN');
}

export function newSettings(userId, workflowId, node) {
  return { type: node.type, enabled: false, id: randomUUID(), userId, triggerId: node.id,
    workflowId, method: node.data.config.method, events: [], credentials: [] };
}

// These credentials belong to one board. Never return their hashes to clients
// or put their secret in the graph. Only the issuing response contains a token.
export function editCredential(state, input, userId) {
  const { credentials } = state;
  let credential;
  if (input.action === 'createCredential') {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 50 || /[\p{Cc}]|https?:|bearer\s/iu.test(name))
      rejectTrigger(400, 'WEBHOOK_INVALID_CREDENTIAL');
    if (credentials.length >= 8) rejectTrigger(400, 'WEBHOOK_CREDENTIAL_LIMIT');
    if (credentials.some(c => c.name.toLowerCase() === name.toLowerCase()))
      rejectTrigger(409, 'WEBHOOK_CREDENTIAL_EXISTS');
    credential = { id: randomUUID(), name };
    credentials.push(credential);
  } else {
    credential = credentials.find(c => c.id === input.credentialId);
    if (!credential) rejectTrigger(400, 'WEBHOOK_INVALID_CREDENTIAL');
    if (state.enabled && credential.id === state.credentialId) {
      // A collaborator must not obtain a new bearer for someone else's live
      // automation (including the original operator's Discord connection).
      if (input.action === 'deleteCredential' || state.userId !== userId)
        rejectTrigger(409, 'WEBHOOK_CREDENTIAL_IN_USE');
      state.lease = randomUUID();
    }
    if (input.action === 'deleteCredential') {
      state.credentials = credentials.filter(c => c.id !== credential.id);
      if (state.credentialId === credential.id) delete state.credentialId;
      state.id = randomUUID();
      return {};
    }
    if (input.action !== 'rotateCredential') rejectTrigger(400, 'INVALID_TRIGGER');
  }
  const token = randomBytes(32).toString('base64url');
  credential.tokenHash = digest(token);
  state.id = randomUUID();
  return { token, issuedCredentialId: credential.id };
}

export function activateTrigger(state, { userId, method, path, credentialId }) {
  let issued = {};
  if (!credentialId && !state.credentials.length) {
    issued = editCredential(state, { action: 'createCredential', name: 'Webhook' }, userId);
  }
  const selected = credentialId ?? state.credentialId ?? state.credentials[0]?.id;
  if (!state.credentials.some(c => c.id === selected)) rejectTrigger(400, 'WEBHOOK_INVALID_CREDENTIAL');
  // Address, optimistic version and execution authorization have different
  // lifetimes. Editing an unrelated credential must not abort an active run.
  Object.assign(state, { enabled: true, userId, method, path, credentialId: selected,
    id: randomUUID(), lease: randomUUID() });
  return issued;
}
