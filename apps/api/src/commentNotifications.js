import { createMemberBoardAclAdapter } from './boardModules/memberAccessPolicy.js';

const acl = createMemberBoardAclAdapter();
const canComment = (db, boardId, user) => acl.authorizeBoard(db, {
  boardId, userId: user.id, email: user.email, action: 'board:edit',
});

// Candidate membership is only a bound on the search. Apply the same overrides,
// restricted-project rules and direct shares as the collaborative writer.
async function editors(db, boardId, actorId) {
  const [rows] = await db.execute(`
    SELECT u.id, u.email FROM boards b
    LEFT JOIN projects p ON p.id=b.project_id
    LEFT JOIN teams t ON t.id=COALESCE(b.direct_team_id,p.team_id)
    JOIN user_accounts u ON u.id IN (b.owner_user_id,b.created_by_user_id,p.owner_user_id,t.owner_user_id)
      OR u.id IN (SELECT user_id FROM board_members WHERE board_id=b.id AND revoked_at IS NULL)
      OR u.id IN (SELECT user_id FROM team_members WHERE team_id=t.id)
      OR u.id IN (SELECT user_id FROM project_members WHERE project_id=p.id)
    WHERE b.id=? AND b.deleted_at IS NULL AND u.id<>?`, [boardId, actorId]);
  const ids = new Set();
  for (const user of rows) if (await canComment(db, boardId, user)) ids.add(user.id);
  return ids;
}

export function commentEvents(inserted, changes) {
  const events = [];
  for (const row of inserted) {
    if (!row.is_deleted) events.push({ row, kind: row.comment_id === row.thread_id ? 'created' : 'reply' });
  }
  for (const { expected: row, stored } of changes) {
    if (row.resolved !== stored.resolved) events.push({ row, kind: row.resolved ? 'resolved' : 'reopened' });
  }
  return events;
}

export async function notifyComments(db, boardId, actorId, seq, events) {
  if (!events.length || !actorId) return;
  const eligible = await editors(db, boardId, actorId);
  const participants = new Map();
  for (const { row, kind } of events) {
    if (kind !== 'created' && !participants.has(row.thread_id)) {
      const [users] = await db.execute(
        'SELECT DISTINCT user_account_id FROM comments WHERE board_id=? AND thread_id=? AND user_account_id IS NOT NULL',
        [boardId, row.thread_id]);
      participants.set(row.thread_id, new Set(users.map(u => u.user_account_id)));
    }
    for (const id of eligible) {
      if (kind !== 'created' && !participants.get(row.thread_id).has(id)) continue;
      await db.execute(`INSERT INTO comment_notifications
        (board_id,comment_id,update_seq,event_kind,actor_id,recipient_id)
        VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id`,
      [boardId, row.comment_id, seq, kind, actorId, id]);
    }
  }
}

// One consistent snapshot for ACL, unread count and page. Never send stored
// summaries: edits and tombstones must be reflected even in old notifications.
export async function inbox(db, user, { read, before, board, countOnly } = {}) {
  const [boards] = await db.execute(
    `SELECT DISTINCT board_id FROM comment_notifications WHERE recipient_id=? ${countOnly ? 'AND read_at IS NULL' : ''}`, [user.id]);
  const allowed = [];
  for (const b of boards) if (await canComment(db, b.board_id, user)) allowed.push(b.board_id);
  if (!allowed.length) return read && read !== 'all' ? null : { items: [], unread: 0 };
  const scope = `n.recipient_id=? AND n.board_id IN (${allowed.map(() => '?').join(',')})`;
  const args = [user.id, ...allowed];
  const joins = `JOIN comments c ON c.board_id=n.board_id AND c.comment_id=n.comment_id
    JOIN boards b ON b.id=n.board_id AND b.deleted_at IS NULL`;
  const visible = `WHERE ${scope} AND c.is_deleted=0`;
  if (read) {
    const single = read !== 'all';
    const [result] = await db.execute(`UPDATE comment_notifications n ${joins}
      SET n.read_at=COALESCE(n.read_at,CURRENT_TIMESTAMP(3)) ${visible}
      ${single ? 'AND n.id=?' : 'AND n.read_at IS NULL'}`, single ? [...args, read] : args);
    if (single && !result.affectedRows) {
      const [found] = await db.execute(`SELECT n.id FROM comment_notifications n ${joins} ${visible} AND n.id=?`, [...args, read]);
      if (!found.length) return null;
    }
  }
  const [[{ unread }]] = await db.execute(`SELECT COUNT(*) unread FROM comment_notifications n ${joins} ${visible} AND n.read_at IS NULL`, args);
  if (countOnly) return { unread: Number(unread), items: [] };
  const [items] = await db.execute(`SELECT CAST(n.id AS CHAR) id,n.event_kind kind,n.board_id boardId,
      b.name boardName,c.thread_id threadId,LEFT(c.body,120) summary,r.resolved,
      u.display_name actor,IF(OCTET_LENGTH(u.avatar_data)<=64000 AND u.avatar_mime_type IN ('image/png','image/jpeg','image/webp'),
        CONCAT('data:',u.avatar_mime_type,';base64,',TO_BASE64(u.avatar_data)),NULL) avatar,
      UNIX_TIMESTAMP(n.created_at)*1000 created,n.read_at IS NOT NULL AS isRead
    FROM comment_notifications n JOIN user_accounts u ON u.id=n.actor_id
    ${joins}
    JOIN comments r ON r.board_id=n.board_id AND r.comment_id=c.thread_id
    ${visible}
    ${board ? 'AND n.board_id=?' : ''} ${before ? 'AND n.id<?' : ''}
    ORDER BY n.id DESC LIMIT 21`, [...args, ...(board ? [board] : []), ...(before ? [before] : [])]);
  return { items: items.slice(0,20), unread: Number(unread), more: items.length > 20 };
}
