import { projectAccess, readProjectContext } from '../apps/api/src/projectAccess.js';
import { recordSharingEvents } from '../apps/api/src/sharingNotifications.js';

// Only called when creating the entire S26 workspace in the seed transaction.
// Three different recipients can act on the invitations in any order.
export async function seedPermissions(db, { team, site, removed, boards }, users, email, uuid) {
  const { alice, bob, carol, dave, erin } = users;
  const [, edit, excluded, , personal] = boards;
  const teamInvite = uuid('s26-team-carol');
  const projectInvite = uuid('s26-project-erin');
  const boardInvite = uuid('s26-board-dave');
  await db.execute(`INSERT INTO team_members (team_id,email,role,user_id)
    VALUES (?,?,'擁有者',?),(?,?,'編輯者',?)`, [team,email('alice'),alice,team,email('bob'),bob]);
  await db.execute(`INSERT INTO team_invitations
    (id,team_id,invited_by_user_id,invited_user_id,invitee_email,role,status)
    VALUES (?,?,?,?,?,'檢視者','pending')`, [teamInvite, team, alice, carol, email('carol')]);

  await db.execute(`INSERT INTO project_invitations
    (id,project_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,
     created_at,responded_at,verification_deferred_at,pending_slot)
    VALUES (?,?,?,?,?,'檢視者','accepted',NOW(3),NOW(3),NOW(3),NULL),
           (?,?,?,?,?,'編輯者','pending',NOW(3),NULL,NULL,1)`,
    [uuid('s26-project-dave'),site,dave,email('dave'),alice,projectInvite,site,erin,email('erin'),alice]);
  await db.execute(`INSERT INTO project_members (project_id,user_id,role,source)
    VALUES (?,?,'檢視者','team'),(?,?,'blocked','team'),(?,?,'檢視者','external')`,
    [site,bob,removed,bob,site,dave]);
  await db.execute(`INSERT INTO board_member_rules (board_id,user_id,is_allowed,role_override)
    VALUES (?,?,0,'編輯者'),(?,?,0,'blocked')`, [edit,bob,excluded,bob]);

  // A personal board has no inherited roles. Each accepted grant needs its own
  // matching invitation. A pending invitation must never create a board member.
  for (const [name, role] of [['bob','編輯者'], ['carol','檢視者']]) {
    const id = uuid('s26-board-' + name);
    await db.execute(`INSERT INTO board_invitations
      (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,responded_at,verification_deferred_at)
      VALUES (?,?,?,?,?,?,'已接受','live',NOW(3),NOW(3),NOW(3))`,
      [id,personal,users[name],email(name),alice,role]);
    await db.execute(`INSERT INTO board_members (board_id,user_id,source_invitation_id,role,granted_at,updated_at)
      VALUES (?,?,?,?,NOW(3),NOW(3))`, [personal,users[name],id,role]);
  }
  await db.execute(`INSERT INTO board_invitations
    (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,pending_slot)
    VALUES (?,?,?,?,?,'檢視者','待接受','live',NOW(3),1)`, [boardInvite,personal,dave,email('dave'),alice]);
  await recordSharingEvents(db, { notices: [
    { userId: carol, kind: 'team.invited', resourceId: team, key: teamInvite },
    { userId: erin, kind: 'project.invited', resourceId: site, key: projectInvite },
    { userId: dave, kind: 'board.invited', resourceId: personal, key: boardInvite },
  ] });
}

// Only inspect the starting positions for the exercises. Actual exports,
// accepting invitations and restoring inheritance are tested on disposable DBs.
export async function checkPermissions(db, { team, site, removed, boards }, users, email, acl) {
  const { bob, carol, dave, erin } = users;
  const [view, edit, excluded, hidden, personal] = boards;
  const subject = (name, boardId) => ({ boardId, userId: users[name], email: email(name) });
  const roles = await acl.getBoardRoles(db, [
    ...boards.map(id => subject('bob', id)),
    subject('carol', personal), subject('dave', personal), subject('dave', view),
    subject('erin', view), subject('carol', view),
  ]);
  const [viewer, editor, boardDenied, projectDenied, personalEditor, personalViewer,
    boardInvitee, guest, projectInvitee, teamInvitee] = roles;
  const bobProject = await readProjectContext(db, site, bob);
  const blocked = await readProjectContext(db, removed, bob);
  const daveProject = await readProjectContext(db, site, dave);
  const erinProject = await readProjectContext(db, site, erin);
  const [rules] = await db.execute(`SELECT board_id,role_override FROM board_member_rules
    WHERE user_id=? AND board_id IN (?,?,?,?)`, [bob,view,edit,excluded,hidden]);
  const overrides = new Map(rules.map(rule => [rule.board_id,rule.role_override]));
  const [[accepted]] = await db.execute(`SELECT id FROM project_invitations WHERE project_id=?
    AND invited_user_id=? AND status='accepted' AND role='檢視者' AND responded_at IS NOT NULL`, [site,dave]);
  const [[projectPending]] = await db.execute(`SELECT id FROM project_invitations WHERE project_id=?
    AND invited_user_id=? AND email_snapshot=? AND role='編輯者' AND status='pending' AND pending_slot=1
    AND (expires_at IS NULL OR expires_at>NOW(3))`, [site,erin,email('erin')]);
  const [[teamPending]] = await db.execute(`SELECT id FROM team_invitations WHERE team_id=?
    AND invited_user_id=? AND invitee_email=? AND role='檢視者' AND status='pending'
    AND (expires_at IS NULL OR expires_at>NOW(3))`, [team,carol,email('carol')]);
  const [[boardPending]] = await db.execute(`SELECT id FROM board_invitations WHERE board_id=?
    AND invited_user_id=? AND email_snapshot=? AND role='檢視者' AND status='待接受' AND pending_slot=1
    AND (expires_at IS NULL OR expires_at>NOW(3))`, [personal,dave,email('dave')]);
  const mayExport = (name, boardId) => acl.authorizeBoard(db, { ...subject(name, boardId), action: 'board:edit' });
  const checks = {
    '01': bobProject.teamRole === '編輯者' && bobProject.projectRole === '檢視者' &&
      bobProject.projectMemberSource === 'team' && viewer === 'viewer' && !overrides.has(view),
    '02': editor === 'editor' && overrides.get(edit) === '編輯者',
    '03': projectAccess(blocked,bob).excluded && projectDenied === null,
    '04': boardDenied === null && overrides.get(excluded) === 'blocked' && viewer === 'viewer',
    '05': accepted && !daveProject.teamRole && daveProject.projectMemberSource === 'external' && guest === 'guest-viewer',
    '06': projectPending && !projectAccess(erinProject,erin).canView && projectInvitee === null,
    '07': personalEditor === 'guest-editor' && personalViewer === 'guest-viewer',
    '08': teamPending && projectPending && boardPending && teamInvitee === null &&
      projectInvitee === null && boardInvitee === null,
    '09': viewer === 'viewer' && personalViewer === 'guest-viewer' && !(await mayExport('bob',view)) &&
      !(await mayExport('carol',personal)) && await mayExport('bob',edit),
    '10': blocked.projectRole === 'blocked' && blocked.teamRole === '編輯者' && !overrides.has(hidden) &&
      overrides.get(excluded) === 'blocked' && projectAccess(bobProject,bob).accessRole === '檢視者',
  };
  const changed = Object.keys(checks).filter(key => !checks[key]).sort();
  const total = Object.keys(checks).length;
  return { total, matched: total - changed.length, changed };
}
