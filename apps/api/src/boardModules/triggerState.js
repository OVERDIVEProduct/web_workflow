import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';

// This private module belongs to the execution service. It is deliberately absent
// from the editable module registry, Yjs, exports and the collaboration revision.
export const TRIGGER_MODULE = 'workflow-trigger';

export function automaticStart(graph) {
  return graph?.nodes?.find(n => n.type === 'webhookTrigger' || n.type === 'scheduleTrigger');
}

// Earlier activations used the same UUID for routing and version checks.
// Keep those addresses and hashes usable without storing the original secret.
export function triggerState(data) {
  if (data?.type !== 'webhookTrigger' || !data.id) return undefined;
  if (Array.isArray(data.credentials)) return data;
  if (!data.tokenHash) return undefined;
  const { tokenHash, ...legacy } = data;
  return { ...legacy, enabled: true, path: data.id, lease: data.id, credentialId: data.id,
    credentials: [{ id: data.id, name: 'Webhook', tokenHash }] };
}

export function pauseTrigger(state) {
  return { ...state, id: randomUUID(), enabled: false, lease: undefined };
}

// Moving a node, adding a note or changing the viewport must not revoke consent.
// Changing executable data, order or wiring does require explicit reactivation.
export function changesAutomation(before, after) {
  if (!automaticStart(before)) return false;
  const execution = graph => ({
    nodes: graph.nodes.map(({ id, type, data }) => ({ id, type, data })),
    edges: graph.edges.map(({ id, source, target, sourceHandle, targetHandle }) =>
      ({ id, source, target, sourceHandle, targetHandle })),
  });
  return !automaticStart(after) || !isDeepStrictEqual(execution(before), execution(after));
}

export async function removeTrigger(db, boardId) {
  await db.execute('UPDATE board_modules SET data_json=JSON_OBJECT(),revision=revision+1 WHERE board_id=? AND module_type=?', [boardId, TRIGGER_MODULE]);
}

// Writers hold the board row FOR UPDATE, just like graph edits. Do not increment
// boards.revision for credentials, timers or delivery history updates.
export async function writeTrigger(db, boardId, state) {
  const json = JSON.stringify(state);
  await db.execute(
    `INSERT INTO board_modules (board_id,module_type,schema_version,data_json,updated_by_user_id)
     VALUES (?,?,1,?,?) ON DUPLICATE KEY UPDATE
     revision=revision+1, data_json=?, updated_by_user_id=?`,
    [boardId, TRIGGER_MODULE, json, state.userId, json, state.userId],
  );
}
