import { projectAccess } from './projectAccess.js';
import { createTeamBoardAclAdapter } from './boardModules/teamBoardAcl.js';

export const canInviteToBoard = role => role === 'owner' || role === 'editor';

// Check the sender's effective role, including any more specific overrides.
function filter({ inviterIds, recipientId }) {
  if (recipientId) return [' AND i.invited_user_id=?', [recipientId]];
  if (inviterIds) return [` AND i.invited_by_user_id IN (${inviterIds.map(() => '?').join(',')})`, inviterIds];
  return ['', []];
}

async function revoke(db, invalid, board) {
  const update = board
    ? "UPDATE board_invitations SET status='已撤銷',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE status='待接受'"
    : "UPDATE project_invitations SET status='revoked',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE status='pending'";
  for (let start = 0; start < invalid.length; start += 100) {
    const ids = invalid.slice(start, start + 100).map(row => row.id);
    await db.execute(`${update} AND id IN (${ids.map(() => '?').join(',')})`, ids);
  }
  return invalid.map(row => ({
    userId: row.recipientId, resourceId: board ? row.boardId : row.projectId,
    kind: board ? 'board.revoked' : 'project.revoked', key: row.id,
  }));
}

async function invalidProjectInvitations(db, scope) {
  const { projectId, teamId, inboxId } = scope;
  const [where, args] = filter(scope);
  const [pending] = await db.execute(`SELECT i.id,i.invited_by_user_id AS userId,
    i.invited_user_id AS recipientId,i.project_id AS projectId,
    t.owner_user_id AS ownerId,p.owner_user_id AS projectOwnerId,p.visibility AS projectVisibility,
    tm.role AS teamRole,pm.role AS projectRole,pm.source AS projectMemberSource
    FROM project_invitations i JOIN projects p ON p.id=i.project_id JOIN teams t ON t.id=p.team_id
    LEFT JOIN team_members tm ON tm.team_id=t.id AND tm.user_id=i.invited_by_user_id
    LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=i.invited_by_user_id
    WHERE ${projectId ? 'p.id' : teamId ? 'p.team_id' : 'i.invited_user_id'}=? AND i.status='pending'
      AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3))${where}`, [projectId ?? teamId ?? inboxId, ...args]);
  return pending.filter(row => {
    const access = projectAccess(row, row.userId);
    return !access.teamMember || !access.canManage;
  });
}

async function invalidBoardInvitations(db, scope) {
  const { boardId, projectId, teamId, inboxId, acl = createTeamBoardAclAdapter(db) } = scope;
  const [where, args] = filter(scope);
  const column = boardId ? 'b.id' : projectId ? 'b.project_id' : teamId ? 'COALESCE(b.direct_team_id,p.team_id)' : 'i.invited_user_id';
  const [pending] = await db.execute(`SELECT i.id,i.invited_by_user_id AS userId,i.board_id AS boardId,u.email,i.invited_user_id AS recipientId
    FROM board_invitations i JOIN boards b ON b.id=i.board_id
    LEFT JOIN projects p ON p.id=b.project_id LEFT JOIN user_accounts u ON u.id=i.invited_by_user_id
    WHERE ${column}=? AND b.deleted_at IS NULL AND i.status='待接受'
      AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3))${where}`, [boardId ?? projectId ?? teamId ?? inboxId, ...args]);
  const roles = await acl.getBoardRoles(db, pending);
  return pending.filter((_, index) => !canInviteToBoard(roles[index]));
}

// Old releases may have left invalid pending rows. GET must not change them.
export async function visibleInvitations(db, type, items, scope) {
  const board = type === 'board';
  if (!items.some(row => row.status === (board ? '待接受' : 'pending'))) return items;
  const invalid = await (board ? invalidBoardInvitations : invalidProjectInvitations)(db, scope);
  const ids = new Set(invalid.map(row => row.id));
  return items.filter(row => !ids.has(row.id));
}

// Writers hold the same scope locks as invitation acceptance. Return notices
// so recipients outside the team also receive the existing inbox refresh.
export async function revokeInvalidProjectInvitations(db, scope) {
  return revoke(db, await invalidProjectInvitations(db, scope), false);
}

export async function revokeInvalidBoardInvitations(db, scope) {
  return revoke(db, await invalidBoardInvitations(db, scope), true);
}

export async function revokeInvalidInvitations(db, scope) {
  if (scope.inviterIds?.length === 0) return [];
  return [...await revokeInvalidProjectInvitations(db, scope), ...await revokeInvalidBoardInvitations(db, scope)];
}
