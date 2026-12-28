import { getAccountSession } from '../accountSessions.js';

export function createPersonalBoardAclAdapter(pool) {
  return {
    mode: 'personal',
    supportsPersonalBoards: true,
    getSession(executor, request) { return getAccountSession(executor ?? pool, request); },
    async authorizeProjectCreate(_connection, { userId, projectId, action }) {
      return action === 'board:create' && typeof userId === 'string' && Boolean(userId) && projectId == null;
    },
    async authorizeBoard(connection, { userId, boardId, action }) {
      if (!userId || !['board:read','board:edit','board:manage','board:delete','workflow:execute'].includes(action)) return false;
      const [rows] = await connection.execute('SELECT id FROM boards WHERE id = ? AND owner_user_id = ? AND project_id IS NULL AND direct_team_id IS NULL AND deleted_at IS NULL', [boardId, userId]);
      return rows.length === 1;
    },
    async listBoards(connection, { userId, projectId }) {
      if (!userId || projectId) return [];
      const [rows] = await connection.execute(`SELECT b.id,b.project_id AS projectId,b.name,b.metadata_json AS metadata,b.revision,
        b.created_at AS createdAt,b.updated_at AS updatedAt,b.owner_user_id AS boardOwnerId,
        b.created_by_user_id AS creatorId,'owner' AS accessRole,1 AS isMine,0 AS isDirectShare,1 AS canMove
        FROM boards b WHERE b.owner_user_id = ? AND b.project_id IS NULL AND b.direct_team_id IS NULL
        AND b.deleted_at IS NULL ORDER BY b.updated_at DESC`, [userId]);
      return rows.map(board => ({ ...board, canDelete: true }));
    },
  };
}
