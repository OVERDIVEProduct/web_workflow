import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createProjectInvitationRepository } from '../src/projectInvitationRepository.js';
import { handleProjectRequest } from '../src/projectHttpApi.js';
import { hashSessionToken } from '../src/accountSessions.js';

const owner = { id: 'owner', email: 'owner@example.test' };
const recipient = { id: 'recipient', email: 'recipient@example.test' };

function fixture({ manager = true, count = 0, grant = null, shares = [], rules = {} } = {}) {
  const state = {
    invitations: [], grant, shares: structuredClone(shares), rules: { ...rules },
    pendingBoardInvites: 1, writes: [], commits: 0, rollbacks: 0, manager, count,
  };
  const journalEvents = [];
  const pool = {
    async getConnection() {
      return {
        execute: pool.execute,
        async beginTransaction() {},
        async commit() { state.commits++; },
        async rollback() { state.rollbacks++; },
        release() {},
      };
    },
    async execute(sql, args = []) {
      const q = sql.trim();
      if (q.startsWith('SET TRANSACTION')) return [[]];
      if (q === 'SELECT team_id FROM projects WHERE id=?') return [[{ team_id: 'team' }]];
      if (q === 'SELECT id FROM teams WHERE id=? FOR UPDATE') return [[{ id: 'team' }]];
      if (q.startsWith('SELECT p.id,p.team_id AS teamId')) {
        return [[{ id: 'project', teamId: 'team', ownerId: 'team-supervisor', teamRole: args[0] === owner.id ? (state.manager ? '編輯者' : '檢視者') : null,
          projectOwnerId: null, projectVisibility: 'Public', projectRole: null, projectMemberSource: null }]];
      }
      if (q === 'SELECT id FROM user_accounts WHERE LOWER(email)=? LIMIT 2') return [args[0] === recipient.email ? [{ id: recipient.id }] : []];
      if (q === 'SELECT id,email FROM user_accounts WHERE id=? FOR UPDATE') return [[recipient]];
      if (q.startsWith('SELECT u.id,u.email,(')) return [[{ ...recipient, verified: 1 }]];
      if (q.startsWith('SELECT 1 FROM team_members')) return [[]];
      if (q.startsWith('SELECT role FROM project_members') || q.startsWith('SELECT role,source FROM project_members')) return [state.grant ? [state.grant] : []];
      if (q.startsWith('SELECT COUNT(*) AS count FROM project_members')) return [[{ count: state.count }]];
      if (q.startsWith('SELECT 1 FROM project_invitations')) return [state.invitations.filter(i => i.status === 'pending').map(() => ({ 1: 1 }))];
    if (q.startsWith('SELECT i.id,i.invited_by_user_id AS userId')) return [state.invitations.filter(i => i.status === 'pending').map(i => ({
      id: i.id, userId: i.invited_by_user_id, projectVisibility: 'Public', teamRole: state.manager ? '編輯者' : '檢視者',
    }))];
      if (q.startsWith('SELECT project_id FROM project_invitations')) {
        const invitation = state.invitations.find(i => i.id === args[0] && i.invited_user_id === args[1]);
        return [invitation ? [{ project_id: invitation.project_id }] : []];
      }
      if (q.startsWith('SELECT * FROM project_invitations')) {
        const invitation = state.invitations.find(i => i.id === args[0] && i.status === 'pending' && i.email_snapshot === args[3]);
        return [invitation ? [invitation] : []];
      }
      if (q.startsWith('SELECT id FROM project_invitations')) return [state.invitations.filter(i => i.id === args[0] && i.status === 'pending')];
      if (q.startsWith('SELECT role FROM project_invitations')) {
        assert.match(q, /id=\? AND project_id=\? AND status='pending'.*expires_at>CURRENT_TIMESTAMP.*FOR UPDATE$/);
        return [state.invitations.filter(i => i.id === args[0] && i.project_id === args[1] && i.status === 'pending')];
      }
      if (q.startsWith('SELECT i.id,i.invited_user_id AS userId')) return [state.invitations];
      if (q.startsWith('SELECT i.id,i.project_id AS projectId')) return [state.invitations.filter(i => i.status === 'pending')];
      if (q.startsWith('SELECT m.board_id AS boardId,m.role')) return [state.shares.filter(share => !share.revoked)];
      if (/^(INSERT|UPDATE|DELETE)/.test(q)) {
        state.writes.push([q, args]);
        if (q.startsWith('INSERT INTO project_invitations')) state.invitations.push({
          id: args[0], project_id: args[1], invited_user_id: args[2], email_snapshot: args[3], invited_by_user_id: args[4], role: args[5], status: 'pending',
        });
        if (q.startsWith('UPDATE project_invitations SET status=')) {
          const next = q.match(/status='([^']+)'/)?.[1];
          for (const invitation of state.invitations) if (invitation.id === args.at(-1)) invitation.status = next;
        }
        if (q.startsWith('UPDATE project_invitations SET role=')) {
          assert.match(q, /SET role=\? WHERE id=\? AND project_id=\? AND status='pending'.*expires_at>CURRENT_TIMESTAMP/);
          state.invitations.find(i => i.id === args[1] && i.project_id === args[2]).role = args[0];
        }
        if (q.startsWith('INSERT INTO project_members')) state.grant = { role: args[2], source: 'external' };
        if (q.startsWith('UPDATE project_members SET role=')) state.grant = { role: args[0], source: 'external' };
        if (q.startsWith('INSERT INTO board_member_rules')) state.rules[args[0]] ??= args[2];
        if (q.startsWith('UPDATE board_members')) state.shares.find(s => s.boardId === args[0]).revoked = true;
        if (q.startsWith('UPDATE board_invitations')) state.pendingBoardInvites = 0;
        return [{ affectedRows: 1 }];
      }
      throw Error('Unexpected SQL: ' + q.slice(0, 110));
    },
  };
  const journal = { async capture() { return { state: {}, audience: [] }; }, async append(_db, event) { journalEvents.push(event.action); } };
  return { state, repo: createProjectInvitationRepository(pool, { journal }), journalEvents };
}

test('unregistered addresses return the localized member error without a pending invitation', async () => {
  const f = fixture();
  await assert.rejects(f.repo.sendInvite(owner, 'project', { email: 'unknown@example.test', role: '檢視者' }),
    { status: 400, code: 'PROJECT_MEMBER_UNREGISTERED' });
  assert.equal(f.state.invitations.length, 0);
});

test('project Email invitation grants access only after acceptance; direct board roles survive', async () => {
  const f = fixture({ shares: [{ boardId: 'board-a', role: '編輯者' }, { boardId: 'board-b', role: '檢視者' }], rules: { 'board-b': 'blocked' } });
  const invitation = await f.repo.sendInvite(owner, 'project', { email: recipient.email, role: '檢視者', duration: '7d' });
  assert.equal(invitation.status, 'pending');
  assert.equal(f.state.grant, null);
  assert.equal(f.state.invitations.length, 1);
  await f.repo.respond(recipient, invitation.id, true);
  assert.deepEqual(f.state.grant, { role: '檢視者', source: 'external' });
  assert.equal(f.state.invitations[0].status, 'accepted');
  assert.deepEqual(f.state.rules, { 'board-a': '編輯者', 'board-b': 'blocked' });
  assert.equal(f.state.shares.every(share => share.revoked), true);
  assert.equal(f.state.pendingBoardInvites, 0);
  assert.deepEqual(f.journalEvents, ['project.invitation.created', 'project.invitation.accepted']);
});

test('removed invitee cannot accept old invitation; a new invite can restore a blocked external member', async () => {
  const f = fixture({ grant: { role: 'blocked', source: 'external' } });
  const old = await f.repo.sendInvite(owner, 'project', { email: recipient.email, role: '編輯者' });
  await f.repo.revoke(owner, 'project', old.id);
  await assert.rejects(f.repo.respond(recipient, old.id, true), { status: 404 });
  assert.equal(f.state.grant.role, 'blocked');
  const fresh = await f.repo.sendInvite(owner, 'project', { email: recipient.email, role: '檢視者' });
  await f.repo.respond(recipient, fresh.id, true);
  assert.equal(f.state.grant.role, '檢視者');
});

test('a project manager can change a pending invitation once without granting access until accepted', async () => {
  const f = fixture();
  const invitation = await f.repo.sendInvite(owner, 'project', { email: recipient.email, role: '編輯者' });
  const edit = { role: '檢視者', expectedRole: '編輯者' };
  await assert.rejects(f.repo.editInvitationRole(recipient, 'project', invitation.id, edit), { status: 404 });
  f.state.manager = false;
  await assert.rejects(f.repo.editInvitationRole(owner, 'project', invitation.id, edit), { status: 403 });
  f.state.manager = true;
  await assert.rejects(f.repo.editInvitationRole(owner, 'other', invitation.id, edit), { status: 404 });
  await assert.rejects(f.repo.editInvitationRole(owner, 'project', invitation.id, { ...edit, role: '擁有者' }), { status: 400 });
  await f.repo.editInvitationRole(owner, 'project', invitation.id, edit);
  assert.equal(f.state.grant, null);
  assert.equal(f.state.invitations[0].role, '檢視者');
  await assert.rejects(f.repo.editInvitationRole(owner, 'project', invitation.id, edit), { status: 409 });
  for (const accept of [true, false]) {
    await assert.rejects(f.repo.respond(recipient, invitation.id, accept, '編輯者'), { status: 409 });
    assert.equal(f.state.invitations[0].status, 'pending');
    assert.equal(f.state.grant, null);
  }
  await f.repo.respond(recipient, invitation.id, true, '檢視者');
  assert.deepEqual(f.state.grant, { role: '檢視者', source: 'external' });
  await assert.rejects(f.repo.editInvitationRole(owner, 'project', invitation.id, { role: '編輯者', expectedRole: '檢視者' }), { status: 404 });
  assert.deepEqual(f.journalEvents, ['project.invitation.created', 'project.invitation.role.changed', 'project.invitation.accepted']);
});

test('acceptance rechecks inviter management and 200-member limit', async () => {
  const f = fixture();
  const invitation = await f.repo.sendInvite(owner, 'project', { email: recipient.email, role: '檢視者' });
  f.state.manager = false;
  assert.deepEqual(await f.repo.inbox(recipient), []);
  await assert.rejects(f.repo.respond(recipient, invitation.id, true), { status: 409 });
  assert.equal(f.state.grant, null);
  assert.equal(f.state.invitations[0].status, 'revoked');
  f.state.manager = true;
  await assert.rejects(f.repo.respond(recipient, invitation.id, true), { status: 404 });
  const replacement = await f.repo.sendInvite(owner, 'project', { email: recipient.email, role: '檢視者' });
  f.state.count = 200;
  await assert.rejects(f.repo.respond(recipient, replacement.id, true), { status: 400 });
  assert.equal(f.state.grant, null);
});

test('project invitation HTTP routes enforce session, origin and expected account', async () => {
  const calls = [];
  const responses = [];
  const invitationRepository = new Proxy({}, { get: (_, name) => async (...args) => {
    calls.push(name);
    if (name === 'respond') responses.push(args.slice(1));
    return name === 'inbox' || name === 'invitations' ? [] : { ok: true };
  } });
  const pool = { async execute(sql, args) { assert.match(sql, /FROM account_sessions/); return [args[0].equals(hashSessionToken('invite-session')) ? [owner] : []]; } };
  const origin = 'http://localhost:5173';
  const server = createServer((req, res) => void handleProjectRequest({ req, res, pool, pathname: new URL(req.url, 'http://x').pathname,
    allowedOrigins: new Set([origin]), invitationRepository, repository: {} }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = { cookie: 'overdrive_account_session=invite-session', origin, 'content-type': 'application/json' };
  try {
    const request = (path, method, body = { expectedAccountId: owner.id }) => fetch(url + path, { method, headers,
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) });
    assert.equal((await request('/api/projects/project/invitations', 'POST', { expectedAccountId: 'other' })).status, 409);
    assert.equal((await request('/api/projects/project/invitations', 'GET')).status, 200);
    assert.equal((await request('/api/projects/project/invitations', 'POST')).status, 201);
    assert.equal((await request('/api/projects/project/invitations/invite', 'PATCH', { expectedAccountId: 'other' })).status, 409);
    assert.equal((await request('/api/projects/project/invitations/invite', 'PATCH')).status, 200);
    assert.equal((await request('/api/projects/project/invitations/invite', 'DELETE')).status, 200);
    assert.equal((await request('/api/project-invitations', 'GET')).status, 200);
    assert.equal((await request('/api/project-invitations/invite/accept', 'POST', { expectedAccountId: owner.id, expectedRole: '編輯者' })).status, 200);
    assert.equal((await request('/api/project-invitations/invite/reject', 'POST')).status, 200);
    assert.deepEqual(responses, [['invite', true, '編輯者'], ['invite', false, undefined]]);
    assert.equal((await request('/api/projects/project/members/other', 'GET')).status, 405);
    assert.deepEqual(calls, ['invitations', 'sendInvite', 'editInvitationRole', 'revoke', 'inbox', 'respond', 'respond']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
