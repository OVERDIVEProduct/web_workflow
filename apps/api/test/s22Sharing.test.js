import test from 'node:test';
import assert from 'node:assert/strict';
import { recordSharingEvents } from '../src/sharingNotifications.js';

function events() {
  const writes = [];
  const db = {
    async execute(sql, params) {
      if (sql.startsWith('SELECT invited_by_user_id')) return [[{ id: 'sender' }]];
      assert.match(sql, /INSERT INTO notifications/);
      assert.match(sql, /ON DUPLICATE KEY UPDATE/);
      writes.push(params);
      return [{ affectedRows: 1 }];
    },
  };
  return { db, writes };
}

test('S22 revoking one grant respects a surviving role, including project or team changes', async () => {
  const { db, writes } = events();
  const recipients = await recordSharingEvents(db, {
    type: 'project',
    id: 'project',
    action: 'project.members.changed',
    after: { state: {} },
    detail: {},
    changes: [
      { resourceId: 'b1', userId: 'A', role: 'editor', current: 'guest-editor' },
      { resourceId: 'b2', userId: 'B', role: 'guest-editor', current: 'guest-viewer' },
      { resourceId: 'b3', userId: 'C', role: 'viewer', current: 'editor' },
      { resourceId: 'b4', userId: 'D', role: 'viewer', current: null },
    ],
  });
  assert.deepEqual(recipients, ['B', 'C', 'D']);
  assert.deepEqual(
    writes.map((args) => args.slice(0, 3)),
    [
      ['B', 'permission.viewer', 'b2'],
      ['C', 'permission.editor', 'b3'],
      ['D', 'permission.removed', 'b4'],
    ],
  );
});

test('team, project and board notices follow the invitation ID without exposing decision details', async () => {
  for (const type of ['team', 'project', 'board']) {
    const { db, writes } = events();
    const none = { state: { invitations: [] } };
    const pending = { state: { invitations: [{ id: 'invite', invited_user_id: 'recipient' }] } };
    for (const action of ['created', 'revoked', 'accepted', 'rejected']) {
      await recordSharingEvents(db, {
        type,
        id: 'resource',
        action: type + '.invitation.' + action,
        before: action === 'created' ? none : pending,
        after: action === 'created' ? pending : none,
        detail: { invitationId: 'invite', reason: 'private info' },
      });
    }
    assert.deepEqual(writes, [
      ['recipient', type + '.invited', 'resource', 'invite'],
      ['recipient', type + '.revoked', 'resource', 'invite'],
      ['sender', type + '.accepted', 'resource', 'invite'],
      ['sender', type + '.rejected', 'resource', 'invite'],
    ]);
  }
});

test('S22 notification persistence failures propagate to the surrounding mutation transaction', async () => {
  const db = {
    async execute() {
      throw Error('inbox unavailable');
    },
  };
  await assert.rejects(
    recordSharingEvents(db, {
      type: 'board',
      id: 'b',
      after: { state: {} },
      detail: {},
      notices: [{ userId: 'applicant', key: 'request-id', kind: 'request.approved' }],
    }),
    /inbox unavailable/,
  );
});
