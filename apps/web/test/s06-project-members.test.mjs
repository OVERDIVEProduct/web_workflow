import test from 'node:test';
import assert from 'node:assert/strict';
import { memberSnapshot, projectMemberChanges, projectMemberEdit, projectOwnerCandidates, projectRecipientIssue, removedProjectMembers } from '../src/features/teams/projectMemberChanges.ts';
import { t } from '../src/features/preferences/translations.ts';

const viewer = '檢視者', editor = '編輯者';
const bob = { userId: 'bob', email: 'bob@example.test', role: viewer, source: 'team', membershipVersion: 1 };
const carol = { ...bob, userId: 'carol', email: 'carol@example.test' };
const david = { userId: 'david', email: 'david@example.test', role: viewer, source: 'external', membershipVersion: null };
const eve = { userId: 'eve', email: 'eve@example.test', role: editor, projectId: 'project', membershipVersion: 3 };

test('S26 an owner, current user or inherited editor cannot accidentally receive the default invitation role', () => {
  const project = { privacy: 'Public', ownerUserId: 'carol', memberGrants: [carol, david] };
  const team = { ownerUserId: 'bob', members: [bob, carol, eve] };
  const roster = memberSnapshot(project, team);
  const check = (email, current = 'bob') => projectRecipientIssue(email, project, team, roster, current);
  assert.equal(check(' CAROL@example.test '), 's26ProjectOwnerDuplicate');
  assert.equal(check(bob.email), 's26TeamOwnerDuplicate');
  assert.equal(check(eve.email, 'eve'), 'boardInviteSelf');
  assert.equal(check(eve.email), 's26ProjectInheritedDuplicate');
  assert.equal(check(david.email), 'memberAlreadyInProject');
  assert.equal(check('fresh@example.test'), undefined);
  assert.equal(projectRecipientIssue(eve.email, { ...project, privacy: 'Private' }, team, roster, 'bob'), undefined);
});

test('S26 excluded team members need the restore action, while outsiders can be re-invited by email', () => {
  const project = { privacy: 'Public', memberGrants: [bob, david].map(member => ({ ...member, role: 'blocked' })) };
  const team = { members: [bob] };
  const roster = memberSnapshot(project, team);
  const check = (email, rejoiningId) => projectRecipientIssue(email, project, team, roster, 'alice', rejoiningId);
  assert.equal(check(bob.email), 's26ProjectRemovedDuplicate');
  assert.equal(check(bob.email, 'bob'), 's26ProjectRemovedDuplicate');
  assert.equal(check(david.email), undefined);
  assert.equal(projectRecipientIssue(bob.email, { ...project, privacy: 'Private' }, team, roster, 'alice'), 's26ProjectRemovedDuplicate');
  assert.equal(projectRecipientIssue(bob.email, { ...project, privacy: 'Private' }, team, roster, 'alice', 'bob'), undefined);
});

test('S26 project then team removal hides the former member but keeps the exclusion for future team membership', () => {
  const project = { privacy: 'Public', memberGrants: [{ ...bob, role: 'blocked' }] };
  const team = { members: [bob, carol] };
  const removed = snapshot => removedProjectMembers(snapshot, new Set()).map(member => member.userId);
  assert.deepEqual(removed(memberSnapshot(project, team)), ['bob']);
  const departed = { ...project, memberGrants: [{ ...bob, role: 'blocked', source: 'external', membershipVersion: null }] };
  const remaining = { members: [carol] };
  const snapshot = memberSnapshot(departed, remaining);
  assert.deepEqual(removed(snapshot), []);
  assert.equal(projectRecipientIssue(' BOB@example.test ', departed, remaining, snapshot, 'alice'), undefined);
  assert.deepEqual(projectMemberEdit(snapshot.initial, carol, editor).map(change => change.userId), ['carol']);
  assert.equal(snapshot.initial[0].role, 'blocked');
  const rejoined = memberSnapshot(project, team);
  assert.deepEqual(removed(rejoined), ['bob']);
  assert.equal(projectRecipientIssue(bob.email, project, team, rejoined, 'alice'), 's26ProjectRemovedDuplicate');
});

test('S26 a pending re-invitation appears only under invitations and cannot be sent twice', () => {
  const project = { privacy: 'Public', memberGrants: [{ ...bob, role: 'blocked' }, { ...david, role: 'blocked' }] };
  const team = { members: [bob] };
  const snapshot = memberSnapshot(project, team);
  const pending = new Set([bob.email, david.email]);
  assert.deepEqual(removedProjectMembers(snapshot, pending), []);
  for (const email of pending) {
    assert.equal(projectRecipientIssue(email.toUpperCase(), project, team, snapshot, 'alice', undefined, pending), 's26ProjectInvitationPending');
  }
  pending.clear();
  assert.equal(projectRecipientIssue(david.email, project, team, snapshot, 'alice', undefined, pending), undefined);
  assert.deepEqual(removedProjectMembers(snapshot, pending).map(member => member.userId), ['bob']);
});

test('S26 the owner selector follows the destination roster without offering excluded accounts', () => {
  const project = { teamId: 'first', memberGrants: [{ ...bob, role: 'blocked' }, carol] };
  assert.deepEqual(projectOwnerCandidates(project, { id: 'first', members: [bob, carol] }), [carol]);
  const differentAccount = { ...bob, userId: 'new-account' };
  const otherTeam = { id: 'second', ownerUserId: 'bob', members: [{ ...bob, email: 'new@example.test' }, eve, differentAccount] };
  assert.deepEqual(projectOwnerCandidates(project, otherTeam), [eve, differentAccount]);
  assert.deepEqual(projectOwnerCandidates(project, { members: [{ email: ' BOB@example.test ' }] }), []);
  assert.deepEqual(projectOwnerCandidates(project, undefined), []);
});

test('S26 row save never sends another member, including when restoring and removing', () => {
  const grants = [bob, carol, david];
  const expected = { role: viewer, source: 'team', membershipVersion: 1 };
  assert.deepEqual(projectMemberEdit(grants, bob, viewer), []);
  assert.deepEqual(projectMemberEdit(grants, bob, editor), [{ userId: bob.userId, role: editor, expected }]);
  assert.deepEqual(projectMemberEdit(grants, bob, 'blocked'), [{ userId: bob.userId, role: null, expected }]);
  assert.deepEqual(projectMemberEdit(grants, bob, 'inherit'), [{ userId: bob.userId, role: 'inherit', expected }]);
  assert.deepEqual(projectMemberEdit(grants, eve, 'inherit'), []);
  assert.deepEqual(projectMemberEdit(grants, eve, 'blocked'), [
    { userId: eve.userId, email: eve.email, role: null, membershipVersion: 3, expected: null },
  ]);
  const removed = { ...bob, role: 'blocked' };
  assert.deepEqual(projectMemberEdit([removed, carol], removed, 'inherit'), [
    { userId: bob.userId, role: 'inherit', expected: { ...expected, role: 'blocked' } },
  ]);
});

test('S06 snapshot excludes inherited members, preserving independent external grants even for team accounts', () => {
  const project = { id: 'project', privacy: 'Public', memberGrants: [bob, david] };
  const team = { members: [bob, carol, eve, { ...david, role: editor, membershipVersion: 4 }] };
  const { initial, roster } = memberSnapshot(project, team);
  assert.deepEqual(initial.map(m => m.userId), ['bob', 'david']);
  assert.equal(initial[1].source, 'external');
  assert.equal(initial[1].membershipVersion, null);
  assert.equal(roster.get(eve.email).membershipVersion, 3);
  assert.deepEqual(projectMemberChanges(initial, [...initial].reverse()), []);
});

test('S06 dirty draft keeps original role and join version across background refreshes', () => {
  const project = { memberGrants: [bob, carol] };
  const team = { members: [bob, carol] };
  const { initial, roster } = memberSnapshot(project, team);
  const draft = initial.map(m => m.userId === bob.userId ? { ...m, role: editor } : m);
  project.memberGrants = [{ ...bob, role: editor, membershipVersion: 2 }, carol, david];
  team.members = [{ ...bob, membershipVersion: 2 }, carol];
  assert.equal(roster.get(bob.email).membershipVersion, 1);
  assert.deepEqual(projectMemberChanges(initial, draft), [
    { userId: bob.userId, expected: { role: viewer, source: 'team', membershipVersion: 1 }, role: editor },
  ]);
  assert.deepEqual(projectMemberChanges(initial, initial), []);
});

test('S26 diff distinguishes restoring team inheritance from persistent exclusion', () => {
  const draft = [{ ...bob, email: 'changed@example.test' }, { ...david, userId: null }, { ...eve, source: 'team' }];
  assert.deepEqual(projectMemberChanges([bob, carol], draft), [
    { userId: carol.userId, expected: { role: viewer, source: 'team', membershipVersion: 1 }, role: 'inherit' },
    { userId: null, email: david.email, role: viewer, membershipVersion: null, expected: null },
    { userId: eve.userId, email: eve.email, role: editor, membershipVersion: 3, expected: null },
  ]);
  assert.deepEqual(projectMemberChanges([bob], [{ ...bob, role: 'blocked' }]), [
    { userId: bob.userId, expected: { role: viewer, source: 'team', membershipVersion: 1 }, role: null },
  ]);
  assert.deepEqual(projectMemberChanges([{ ...bob, role: 'blocked' }], [{ ...bob, role: 'inherit' }]), [
    { userId: bob.userId, expected: { role: 'blocked', source: 'team', membershipVersion: 1 }, role: 'inherit' },
  ]);
});

test('S06 project member errors and reload confirmation are available in both languages', () => {
  for (const key of ['projectMemberConflict', 'reloadProjectMembers', 'discardProjectMemberChanges',
    'projectMemberReloadFailed', 'memberEmailUnregistered', 'projectMemberLimit', 's26OwnerUnavailable',
    's26ProjectInviteNotice', 's26ProjectInvitationPending']) {
    assert.match(t('zh-TW', key), /[\u4e00-\u9fff]/u);
    assert.match(t('en', key), /^[\x20-\x7e]+$/);
  }
});
