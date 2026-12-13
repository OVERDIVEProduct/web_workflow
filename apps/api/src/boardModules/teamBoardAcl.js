import { createPersonalBoardAclAdapter } from "./personalBoardAcl.js";

const normalizeEmail = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const MANAGER_ROLES = new Set(["擁有者", "管理員", "owner", "admin"]);
const EDITOR_ROLES = new Set(["編輯者", "editor", "成員", "member"]);
const TEAM_ACCESS = "團隊成員皆可存取";

/** Composite ACL: preserves personal-board rules and adds DB-backed project/team rules. */
export function createTeamBoardAclAdapter(pool) {
  const personal = createPersonalBoardAclAdapter(pool);

  async function teamContext(connection, boardId, userId, email) {
    const normalizedEmail = normalizeEmail(email);
    if (!userId || !normalizedEmail) return null;
    const [rows] = await connection.execute(
      `SELECT b.id, b.project_id AS projectId, b.created_by_user_id AS creatorId,
              p.team_id AS teamId, t.owner_email AS ownerEmail, tm.role AS teamRole,
              COALESCE(s.access_mode, ?) AS accessMode
         FROM boards b
         JOIN projects p ON p.id = b.project_id
         JOIN teams t ON t.id = p.team_id
         LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.email = ?
         LEFT JOIN board_access_settings s ON s.board_id = b.id
        WHERE b.id = ? AND b.deleted_at IS NULL LIMIT 1`,
      [TEAM_ACCESS, normalizedEmail, boardId],
    );
    return rows[0] ?? null;
  }

  async function teamPermission(connection, boardId, userId, email, action) {
    if (!["board:read", "board:edit", "board:delete", "workflow:execute"].includes(action)) return false;
    const context = await teamContext(connection, boardId, userId, email);
    if (!context) return false;
    if (context.creatorId === userId || normalizeEmail(context.ownerEmail) === normalizeEmail(email) || MANAGER_ROLES.has(context.teamRole)) return true;
    if (!context.teamRole) {
      const [guestRows] = await connection.execute(
        `SELECT permission FROM board_team_guest_invitations
          WHERE board_id = ? AND email = ? AND status = '已接受' AND revoked_at IS NULL
            LIMIT 1`,
        [boardId, normalizeEmail(email)],
      );
      const guestPermission = guestRows[0]?.permission;
      if (!guestPermission) return false;
      if (action === 'board:read') return true;
      if (action === 'board:edit' || action === 'workflow:execute') return guestPermission === '編輯者';
      return false;
    }

    const [overrides] = await connection.execute(
      "SELECT permission FROM board_member_permissions WHERE board_id = ? AND email = ? LIMIT 1",
      [boardId, normalizeEmail(email)],
    );
    const override = overrides[0]?.permission;
    let allowed = context.accessMode === TEAM_ACCESS;
    if (context.accessMode !== TEAM_ACCESS) {
      const [allowedRows] = await connection.execute(
        "SELECT 1 FROM board_allowed_members WHERE board_id = ? AND email = ? LIMIT 1",
        [boardId, normalizeEmail(email)],
      );
      allowed = allowedRows.length > 0;
    }
    // An explicit member override grants access in restricted mode, matching the legacy rules.
    if (override) allowed = true;
    if (!allowed) return false;

    const baseCanEdit = EDITOR_ROLES.has(context.teamRole);
    const canEdit = override ? override === "編輯者" : baseCanEdit;
    if (action === "board:read") return true;
    if (action === "board:edit" || action === "workflow:execute") return canEdit;
    // Destructive board operations remain reserved for managers and creator.
    return false;
  }

  return {
    mode: "team",
    supportsPersonalBoards: true,
    revalidateReads: true,
    async getSession(executor, request) { return personal.getSession(executor ?? pool, request); },
    async authorizeProjectCreate(connection, { userId, email, projectId, action }) {
      if (action !== "board:create") return false;
      if (projectId == null) return Boolean(userId);
      if (!userId || !normalizeEmail(email)) return false;
      const [rows] = await connection.execute(
        `SELECT tm.role, t.owner_email FROM projects p
         JOIN teams t ON t.id = p.team_id
         LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.email = ?
         WHERE p.id = ? LIMIT 1`,
        [normalizeEmail(email), projectId],
      );
      const row = rows[0];
      return Boolean(row && (normalizeEmail(row.owner_email) === normalizeEmail(email) || MANAGER_ROLES.has(row.role) || EDITOR_ROLES.has(row.role)));
    },
    async getBoardRole(connection, { userId, email, anonymousSessionId, boardId }) {
      const [rows] = await connection.execute("SELECT project_id AS projectId FROM boards WHERE id = ? AND deleted_at IS NULL LIMIT 1", [boardId]);
      if (!rows.length) return null;
      if (rows[0].projectId == null) {
        const owner = await personal.authorizeBoard(connection, { userId, anonymousSessionId, boardId, action: "board:delete" });
        if (owner) return "owner";
        const canEdit = await personal.authorizeBoard(connection, { userId, anonymousSessionId, boardId, action: "board:edit" });
        return canEdit ? "guest-editor" : null;
      }
      const context = await teamContext(connection, boardId, userId, email);
      if (!context) return null;
      if (context.creatorId === userId || normalizeEmail(context.ownerEmail) === normalizeEmail(email) || MANAGER_ROLES.has(context.teamRole)) return "owner";
      if (context.teamRole) {
        if (!await teamPermission(connection, boardId, userId, email, "board:read")) return null;
        return await teamPermission(connection, boardId, userId, email, "board:edit") ? "editor" : "viewer";
      }
      const [guestRows] = await connection.execute(
        `SELECT permission FROM board_team_guest_invitations WHERE board_id = ? AND email = ?
          AND status = '已接受' AND revoked_at IS NULL LIMIT 1`,
        [boardId, normalizeEmail(email)],
      );
      return guestRows[0]?.permission === "編輯者" ? "guest-editor" : guestRows.length ? "guest-viewer" : null;
    },
    async authorizeBoard(connection, { userId, email, anonymousSessionId, boardId, action }) {
      const [rows] = await connection.execute(
        "SELECT project_id AS projectId FROM boards WHERE id = ? AND deleted_at IS NULL LIMIT 1",
        [boardId],
      );
      if (!rows.length) return false;
      if (rows[0].projectId == null) {
        return personal.authorizeBoard(connection, { userId, anonymousSessionId, boardId, action });
      }
      return teamPermission(connection, boardId, userId, email, action);
    },
    async listBoards(connection, { userId, email, anonymousSessionId, projectId }) {
      const personalBoards = await personal.listBoards(connection, { userId, anonymousSessionId, projectId: projectId && "__team_project_only__" });
      if (projectId === undefined || projectId === null || projectId === "") {
        // Personal adapter returns only personal boards when projectId is omitted.
      }
      if (!userId || !normalizeEmail(email)) return personalBoards;
      const params = [normalizeEmail(email)];
      let projectFilter = "";
      if (projectId) { projectFilter = " AND b.project_id = ?"; params.push(projectId); }
      const [rows] = await connection.execute(
        `SELECT b.id, b.project_id AS projectId, b.name, b.metadata_json AS metadata,
                b.revision, b.created_at AS createdAt, b.updated_at AS updatedAt,
                b.created_by_user_id AS creatorId, t.owner_email AS ownerEmail, tm.role AS teamRole
           FROM boards b JOIN projects p ON p.id = b.project_id
           JOIN teams t ON t.id = p.team_id
           LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.email = ?
          WHERE b.deleted_at IS NULL AND (tm.email IS NOT NULL OR t.owner_email = ? OR b.created_by_user_id = ?)` + projectFilter + " ORDER BY b.updated_at DESC",
        [normalizeEmail(email), normalizeEmail(email), userId, ...(projectId ? [projectId] : [])],
      );
      const visible = [];
      for (const board of rows) {
        if (await teamPermission(connection, board.id, userId, email, "board:read") || board.creatorId === userId) {
          visible.push({ ...board, accessRole: MANAGER_ROLES.has(board.teamRole) || normalizeEmail(email) === normalizeEmail(board.ownerEmail) ? "owner" : EDITOR_ROLES.has(board.teamRole) ? "editor" : "viewer" });
        }
      }
      const [guestBoards] = await connection.execute(
        `SELECT b.id, b.project_id AS projectId, b.name, b.metadata_json AS metadata,
                b.revision, b.created_at AS createdAt, b.updated_at AS updatedAt,
                i.permission AS guestPermission
           FROM board_team_guest_invitations i JOIN boards b ON b.id = i.board_id
          WHERE i.email = ? AND i.status = '已接受' AND i.revoked_at IS NULL
            AND b.deleted_at IS NULL
            AND b.project_id IS NOT NULL ORDER BY b.updated_at DESC`,
        [normalizeEmail(email)],
      );
      const guests = guestBoards.filter(board => !projectId || board.projectId === projectId)
        .map(board => ({ ...board, accessRole: board.guestPermission === '編輯者' ? 'guest-editor' : 'guest-viewer' }));
      return [...personalBoards, ...visible, ...guests];
    },
  };
}
