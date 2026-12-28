import { randomUUID } from 'node:crypto';
import { inbox as comments } from './commentNotifications.js';
import { createTeamBoardAclAdapter } from './boardModules/teamBoardAcl.js';
import { projectAccess } from './projectAccess.js';

const query = async (db, sql, args) => (await db.execute(sql, args))[0];
const writers = new Set(['owner', 'editor', 'guest-editor']);

// Called inside the mutation transaction, before the metadata commit sequencer.
// Only opaque references go into the inbox. Resolve labels again under the current ACL.
export async function recordSharingEvents(
  db,
  { type, id, action, before, after, detail, notices = [], changes = [] },
) {
  const events = [...notices];
  if (type === 'team' || type === 'board' || type === 'project') {
    const pending = new Map((before?.state?.invitations ?? []).map((i) => [i.id, i]));
    for (const item of after.state.invitations ?? []) {
      if (!pending.has(item.id) && item.invited_user_id)
        events.push({ userId: item.invited_user_id, kind: type + '.invited', key: item.id });
    }
    const previous = pending.get(detail.invitationId);
    if (previous?.invited_user_id && action.endsWith('.revoked'))
      events.push({ userId: previous.invited_user_id, kind: type + '.revoked', key: previous.id });
    if (previous && /\.invitation\.(accepted|rejected)$/.test(action)) {
      const table = type === 'board' ? 'board_invitations' : type === 'project' ? 'project_invitations' : 'team_invitations';
      const [sender] = await query(db, 'SELECT invited_by_user_id AS id FROM ' + table + ' WHERE id=?', [
        previous.id,
      ]);
      if (sender?.id)
        events.push({ userId: sender.id, kind: type + '.' + action.split('.').at(-1), key: previous.id });
    }
  }
  for (const [userId, role] of before?.roles ?? [])
    changes.push({ userId, role, current: after.roles?.get(userId), resourceId: id });
  for (const { userId, resourceId, role, current } of changes) {
    if (!current || writers.has(role) !== writers.has(current))
      events.push({
        userId,
        resourceId,
        kind: !current ? 'permission.removed' : writers.has(current) ? 'permission.editor' : 'permission.viewer',
        key: randomUUID(),
      });
  }
  for (const { userId, kind, key, resourceId = id } of events) {
    await db.execute(
      `INSERT INTO notifications(recipient_id,event_kind,resource_id,event_key)
      VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE id=id`,
      [userId, kind, resourceId, key],
    );
  }
  return events.map((e) => e.userId);
}

// An expired invitation may have no subsequent writer. Materialize once on inbox refresh.
async function expired(db, userId) {
  // Serialize inbox refreshes for one recipient before opening the consistent read snapshot.
  await db.execute('SELECT id FROM user_accounts WHERE id=? FOR UPDATE', [userId]);
  // A standalone SELECT avoids INSERT ... SELECT taking shared gap locks on missing event keys.
  const missing = await query(db,
    `SELECT i.kind, i.resourceId, i.id, CAST(i.expires_at AS CHAR) AS created FROM (
       SELECT 'board.expired' AS kind, board_id AS resourceId, id, expires_at FROM board_invitations
       WHERE invited_user_id=? AND status IN ('待接受','已逾期') AND expires_at<=CURRENT_TIMESTAMP(3)
       UNION ALL
       SELECT 'team.expired', team_id, id, expires_at FROM team_invitations
       WHERE invited_user_id=? AND status IN ('pending','expired') AND expires_at<=CURRENT_TIMESTAMP(3)
       UNION ALL
       SELECT 'project.expired', project_id, id, expires_at FROM project_invitations
       WHERE invited_user_id=? AND status IN ('pending','expired') AND expires_at<=CURRENT_TIMESTAMP(3)
     ) i
     WHERE NOT EXISTS (SELECT 1 FROM notifications n
       WHERE n.recipient_id=? AND n.event_kind=i.kind AND n.event_key=i.id)
     ORDER BY i.kind, i.id`,
    [userId, userId, userId, userId],
  );
  const batchSize = 100;
  for (let offset = 0; offset < missing.length; offset += batchSize) {
    const batch = missing.slice(offset, offset + batchSize);
    await db.execute(
      `INSERT INTO notifications(recipient_id,event_kind,resource_id,event_key,created_at)
       VALUES ${batch.map(() => '(?,?,?,?,?)').join(',')}
       ON DUPLICATE KEY UPDATE id=id`,
      batch.flatMap(row => [userId, row.kind, row.resourceId, row.id, row.created]),
    );
  }
}

export async function loadNotificationInbox(repository, user, options) {
  const load = () => repository.transaction(db => notificationInbox(db, user, options));
  try {
    return await load();
  } catch (error) {
    // InnoDB rolled back the whole transaction. Retry only this idempotent inbox operation once.
    if (error.code !== 'ER_LOCK_DEADLOCK') throw error;
    return load();
  }
}

export async function notificationInbox(db, user, { filter, read, before, commentBefore, board, countOnly }) {
  await expired(db, user.id);
  if (read === 'all' || read?.startsWith('n')) {
    const all = read === 'all';
    const result = await query(
      db,
      'UPDATE notifications SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP(3)) WHERE recipient_id=? AND ' +
        (all ? 'read_at IS NULL' : 'id=?'),
      all ? [user.id] : [user.id, read.slice(1)],
    );
    if (!all && !result.affectedRows) return null;
  }
  const includeComments = !board ? ['all', 'unread', 'comments'].includes(filter) : true;
  const page = await comments(db, user, {
    countOnly: countOnly || !includeComments,
    before: commentBefore,
    board,
    unreadOnly: filter === 'unread',
    read: read === 'all' ? 'all' : read?.startsWith('c') ? read.slice(1) : null,
  });
  if (!page) return null;
  const [total] = await query(
    db,
    'SELECT COUNT(*) AS unread FROM notifications WHERE recipient_id=? AND read_at IS NULL',
    [user.id],
  );
  const unread = page.unread + Number(total.unread);
  if (countOnly) return { unread, items: [] };
  const conditions = {
    all: '',
    unread: 'AND read_at IS NULL',
    invitations: "AND (event_kind LIKE 'team.%' OR event_kind LIKE 'board.%' OR event_kind LIKE 'project.%')",
    permissions: "AND event_kind LIKE 'permission.%'",
    requests: "AND event_kind LIKE 'request.%'",
  };
  // An expiry can be recorded later than its event time. Keep the existing ID cursor,
  // but seek by the same (time, numeric ID) pair used to select each page.
  const seek = before ? `AND (n.created_at,n.id) < (
    SELECT anchor.created_at,anchor.id FROM notifications anchor
    WHERE anchor.recipient_id=? AND anchor.id=CAST(? AS UNSIGNED))` : '';
  const rows =
    board || filter === 'comments'
      ? []
      : await query(
          db,
          `SELECT CAST(n.id AS CHAR) AS id,n.event_kind AS kind,n.resource_id AS resourceId,
    IF(n.event_kind='request.created',n.event_key,NULL) AS requestId,
    UNIX_TIMESTAMP(n.created_at)*1000 AS created,n.read_at IS NOT NULL AS isRead FROM notifications n
    WHERE n.recipient_id=? ${conditions[filter]} ${seek} ORDER BY n.created_at DESC, n.id DESC LIMIT 21`,
          before ? [user.id, user.id, before] : [user.id],
        );
  const items = [
    ...page.items.map((item) => ({ ...item, id: 'c' + item.id })),
    ...rows.map((item) => ({ ...item, id: 'n' + item.id })),
  ];
  // Stable sort keeps comments first on ties and preserves each source's numeric ID order.
  items.sort((a, b) => Number(b.created) - Number(a.created));
  const visible = items.slice(0, 20);
  const acl = createTeamBoardAclAdapter();
  const projectIds = [...new Set(visible.filter(item => item.resourceId && item.kind.startsWith('project.')).map(item => item.resourceId))];
  const projectNames = new Map();
  if (projectIds.length) {
    const projects = await query(db, `SELECT p.id,p.name,p.visibility AS projectVisibility,p.owner_user_id AS projectOwnerId,
      t.owner_user_id AS ownerId,tm.role AS teamRole,pm.role AS projectRole,pm.source AS projectMemberSource,
      i.id AS pendingInviteId FROM projects p JOIN teams t ON t.id=p.team_id
      LEFT JOIN team_members tm ON tm.team_id=p.team_id AND tm.user_id=?
      LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=?
      LEFT JOIN project_invitations i ON i.project_id=p.id AND i.invited_user_id=? AND i.email_snapshot=?
        AND i.status='pending' AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3))
      WHERE p.id IN (${projectIds.map(() => '?').join(',')})`,
    [user.id, user.id, user.id, user.email.toLowerCase(), ...projectIds]);
    for (const project of projects) if (project.pendingInviteId || projectAccess(project, user.id).canView) projectNames.set(project.id, project.name);
  }
  const boardIds = [...new Set(visible.filter(item => item.resourceId && !item.kind.startsWith('team.') && !item.kind.startsWith('project.'))
    .map(item => item.resourceId))];
  const roles = await acl.getBoardRoles(db, boardIds.map(boardId => ({ boardId, userId: user.id, email: user.email })));
  const access = new Map(boardIds.map((id, i) => [id, roles[i]]));
  const readable = boardIds.filter(id => access.get(id));
  const labels = new Map();
  if (readable.length) {
    const names = await query(db, `SELECT id,name FROM boards WHERE deleted_at IS NULL AND id IN (${readable.map(() => '?').join(',')})`, readable);
    for (const row of names) labels.set(row.id, row.name);
  }
  for (const item of visible) {
    // Only a current sharing manager may use a request notice to locate a review.
    const { requestId } = item;
    delete item.requestId;
    if (!item.resourceId) continue;
    if (item.kind.startsWith('team.')) continue;
    if (item.kind.startsWith('project.')) { item.projectName = projectNames.get(item.resourceId); continue; }
    item.boardName = labels.get(item.resourceId);
    const role = access.get(item.resourceId);
    if (labels.has(item.resourceId) && (role === 'owner' || role === 'editor') && requestId) item.requestId = requestId;
  }
  return { unread, items: visible, more: page.more || items.length > 20 };
}
