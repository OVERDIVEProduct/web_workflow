import { getAccountSession } from '../accountSessions.js';
import { getAnonymousSession } from '../anonymousSessions.js';

// Independent of the Team/Project subsystem. Only owner-created personal boards
// are covered; existing team boards and legacy ownerless boards remain fail closed.
export function createPersonalBoardAclAdapter(pool) {
  return {
    mode: 'personal',
    supportsPersonalBoards: true,
    async getSession(executor, request) {
      const member = await getAccountSession(executor ?? pool, request);
      if (member) return member;
      const guest = await getAnonymousSession(executor ?? pool, request);
      return guest ? { ...guest, anonymousDev: false, anonymousGuest: true } : null;
    },
    async authorizeProjectCreate(_connection, { userId, projectId, action }) {
      return action === 'board:create' && typeof userId === 'string' && Boolean(userId) && projectId == null;
    },
    async authorizeBoard(connection, { userId, anonymousSessionId, boardId, action }) {
      if (userId) {
        if (!['board:read','board:edit','board:delete','workflow:execute'].includes(action)) return false;
        const [rows] = await connection.execute(`SELECT id FROM boards WHERE id = ? AND owner_user_id = ? AND project_id IS NULL AND direct_team_id IS NULL AND deleted_at IS NULL`, [boardId, userId]);
        return rows.length === 1;
      }
      if (!anonymousSessionId || !['board:read','board:edit'].includes(action)) return false;
      const [rows] = await connection.execute(`SELECT b.id FROM boards b
        JOIN board_guest_grants g ON g.board_id = b.id
        JOIN board_guest_invites i ON i.id = g.invite_id AND i.board_id = b.id
        JOIN anonymous_sessions s ON s.id = g.anonymous_session_id
        WHERE b.id = ? AND b.deleted_at IS NULL AND b.project_id IS NULL AND b.direct_team_id IS NULL AND b.created_by_user_id IS NOT NULL
          AND g.anonymous_session_id = ? AND i.revoked_at IS NULL AND i.expires_at > UTC_TIMESTAMP(3)
          AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP(3) AND s.absolute_expires_at > UTC_TIMESTAMP(3) LIMIT 1`, [boardId, anonymousSessionId]);
      return rows.length === 1;
    },
    async listBoards(connection, { userId, anonymousSessionId, projectId }) {
      if (projectId) return [];
      const columns = `b.id, b.project_id AS projectId, b.name, b.metadata_json AS metadata, b.revision, b.created_at AS createdAt, b.updated_at AS updatedAt, b.owner_user_id AS boardOwnerId, b.created_by_user_id AS creatorId`;
      if (userId) {
        const [rows] = await connection.execute(`SELECT ${columns}, 'owner' AS accessRole, 1 AS isMine, 0 AS isDirectShare, 1 AS canMove FROM boards b WHERE b.owner_user_id = ? AND b.project_id IS NULL AND b.direct_team_id IS NULL AND b.deleted_at IS NULL ORDER BY b.updated_at DESC`, [userId]);
        return rows;
      }
      if (!anonymousSessionId) return [];
      const [rows] = await connection.execute(`SELECT DISTINCT ${columns}, 'guest-editor' AS accessRole FROM boards b
        JOIN board_guest_grants g ON g.board_id = b.id JOIN board_guest_invites i ON i.id = g.invite_id AND i.board_id = b.id JOIN anonymous_sessions s ON s.id = g.anonymous_session_id
        WHERE g.anonymous_session_id = ? AND b.deleted_at IS NULL AND b.project_id IS NULL AND b.direct_team_id IS NULL AND b.created_by_user_id IS NOT NULL
          AND i.revoked_at IS NULL AND i.expires_at > UTC_TIMESTAMP(3) AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP(3) AND s.absolute_expires_at > UTC_TIMESTAMP(3) ORDER BY b.updated_at DESC`, [anonymousSessionId]);
      return rows;
    },
  };
}
