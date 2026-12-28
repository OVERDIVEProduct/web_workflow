import test from 'node:test';
import assert from 'node:assert/strict';
import { memberSnapshot, projectMemberChanges } from '../src/features/teams/projectMemberChanges.ts';
import { t } from '../src/features/preferences/translations.ts';

const viewer = '檢視者', editor = '編輯者';
const bob = { userId: 'bob', email: 'bob@example.test', role: viewer, source: 'team', membershipVersion: 1 };
const carol = { ...bob, userId: 'carol', email: 'carol@example.test' };
const david = { userId: 'david', email: 'david@example.test', role: viewer, source: 'external', membershipVersion: null };
const eve = { userId: 'eve', email: 'eve@example.test', role: editor, projectId: 'project', membershipVersion: 3 };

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
    'projectMemberReloadFailed', 'memberEmailUnregistered', 'projectMemberLimit']) {
    assert.match(t('zh-TW', key), /[\u4e00-\u9fff]/u);
    assert.match(t('en', key), /^[\x20-\x7e]+$/);
  }
});
