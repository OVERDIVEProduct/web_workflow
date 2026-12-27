import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTeamBoardAclAdapter } from '../apps/api/src/boardModules/teamBoardAcl.js';
import { recordSharingEvents } from '../apps/api/src/sharingNotifications.js';

// Called once for newly created boards in the seed transaction. Never upsert
// membership, restore revoked grants or reissue invitations on a repeat import.
export async function seedSharing(db, users, ids) {
  const [owner, editor, viewer, member, guest] = users;
  const { discussion, live, offline, architecture } = ids;
  const acl = createTeamBoardAclAdapter(db);
  const subject = (boardId, user) => ({ boardId, userId: user.id, email: user.email });
  const outsiders = [subject(discussion, member), subject(live, guest), subject(architecture, guest)];
  assert.deepEqual(await acl.getBoardRoles(db, [
    subject(discussion, owner), subject(live, owner), subject(offline, owner),
    subject(offline, editor), subject(offline, viewer), ...outsiders,
  ]), ['owner', 'owner', 'owner', 'editor', 'viewer', null, null, null]);

  const accepted = randomUUID(), pending = randomUUID(), request = randomUUID(), guestAccess = randomUUID();
  // Only the accepted invitation grants board access. The seed accounts have
  // no Google verification, so acceptance follows the deferred verification path.
  await db.execute(`INSERT INTO board_invitations
    (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,
     created_at,expires_at,responded_at,verification_deferred_at,pending_slot)
    VALUES (?,?,?,?,?,'編輯者','已接受','live',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3) + INTERVAL 30 DAY,
            CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3),NULL),
           (?,?,?,?,?,'檢視者','已接受','live',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3) + INTERVAL 30 DAY,
            CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3),NULL),
           (?,?,?,?,?,'檢視者','待接受','live',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3) + INTERVAL 30 DAY,
            NULL,NULL,1)`,
    [accepted, discussion, member.id, member.email, owner.id,
     guestAccess, architecture, guest.id, guest.email, owner.id, pending, live, guest.id, guest.email, owner.id]);
  await db.execute(`INSERT INTO board_members (board_id,user_id,source_invitation_id,role,granted_at,updated_at)
    VALUES (?,?,?,'編輯者',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3)),
           (?,?,?,'檢視者',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))`,
    [discussion, member.id, accepted, architecture, guest.id, guestAccess]);
  await db.execute(`INSERT INTO board_access_requests (id,board_id,user_id,role,reason,status,pending_slot)
    VALUES (?,?,?,'編輯者',?,'pending',1)`,
    [request, offline, viewer.id, '想和大家一起核對站點資料，並在白板上標記需要修正的地方。']);

  await recordSharingEvents(db, { notices: [
    { userId: owner.id, kind: 'board.accepted', resourceId: discussion, key: accepted },
    { userId: guest.id, kind: 'board.invited', resourceId: live, key: pending },
    { userId: owner.id, kind: 'board.accepted', resourceId: architecture, key: guestAccess },
    ...[owner, editor].map(user => ({ userId: user.id, kind: 'request.created', resourceId: offline, key: request })),
  ] });
  assert.deepEqual(await acl.getBoardRoles(db, [...outsiders, subject(offline, viewer)]),
    ['guest-editor', null, 'guest-viewer', 'viewer']);

  const favorites = new Set([discussion, live, ids.recommendation ?? offline, ids.highOrder, ids.stock]);
  for (const boardId of favorites) {
    await db.execute('INSERT INTO board_favorites (user_account_id,board_id) VALUES (?,?)', [owner.id, boardId]);
  }
}
