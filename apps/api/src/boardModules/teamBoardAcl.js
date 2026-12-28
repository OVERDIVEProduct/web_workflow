import { createPersonalBoardAclAdapter } from "./personalBoardAcl.js";
import { isTeamManager, projectAccess, readProjectContext } from "../projectAccess.js";

import { boardAccessMode } from './boardAccessMode.js';

const normalizeEmail = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const TEAM_ACCESS = "團隊成員皆可存取";
const guestRole = permission => permission === '編輯者' ? 'guest-editor' : permission === '檢視者' ? 'guest-viewer' : null;

/** Composite ACL: preserves personal-board rules and adds DB-backed project/team rules. */
export function createTeamBoardAclAdapter(pool, { accessModeStorage = boardAccessMode } = {}) {
  const personal = createPersonalBoardAclAdapter(pool);

  async function teamContext(connection, boardId, userId, email) {
    const normalizedEmail = normalizeEmail(email);
    if (!userId || !normalizedEmail) return null;
    const [rows] = await connection.execute(
      `SELECT b.id, b.project_id AS projectId, b.created_by_user_id AS creatorId,
              COALESCE(b.direct_team_id,p.team_id) AS teamId, t.owner_email AS ownerEmail, t.owner_user_id AS ownerId, tm.role AS teamRole,
              COALESCE(p.visibility,'Public') AS projectVisibility, p.owner_user_id AS projectOwnerId, pm.role AS projectRole, pm.source AS projectMemberSource,
              COALESCE(${accessModeStorage.expression}, ?) AS accessMode
         FROM boards b
         LEFT JOIN projects p ON p.id = b.project_id
         JOIN teams t ON t.id = COALESCE(b.direct_team_id,p.team_id)
         LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ?
         LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=?
         ${accessModeStorage.join}
        WHERE b.id = ? AND b.deleted_at IS NULL LIMIT 1`,
      [TEAM_ACCESS, userId, userId, boardId],
    );
    return rows[0] ?? null;
  }

  // Existing board-specific overrides and direct accepted invitations remain independent.
  // Project membership gates inherited access; explicit board invitations retain their legacy scope.
  async function effectiveTeamRole(connection, boardId, userId, email, details = false, loaded) {
    const context = loaded ?? await teamContext(connection, boardId, userId, email);
    if (!context) return null;
    const direct = () => loaded ? guestRole(loaded.directPermission) : directRole(connection, boardId, userId);
    const access = projectAccess(context,userId);
    function result(role, source, canMove = false, canDelete = false) {
      return details ? { role, source, canMove, canDelete } : role;
    }
    if (access.canView) {
      const publicProject = context.projectVisibility === "Public";
      const mayManageAsCreator = context.creatorId === userId && (publicProject || (access.teamMember && access.canManage));
      if (context.ownerId === userId) return result("owner", "inherited", true, true);
      // Keep legacy management rights separate from deletion. A creator may
      // have left the team or been downgraded since creating the board.
      const managesBoard = (publicProject && isTeamManager(context.teamRole)) || mayManageAsCreator;
      if (managesBoard && !details) return "owner";
      // Board-level overrides still take precedence. Restricted mode cannot be bypassed by project role.
      let rule;
      if (access.teamMember) {
        rule = loaded ?? (await connection.execute(
          "SELECT role_override AS permission, is_allowed AS isAllowed FROM board_member_rules WHERE board_id = ? AND user_id = ? LIMIT 1",
          [boardId, userId],
        ))[0][0];
      }
      const override = ["檢視者", "編輯者"].includes(rule?.permission) ? rule.permission : null;
      const allowed = context.accessMode === TEAM_ACCESS
        || (access.teamMember && Number(rule?.isAllowed) === 1);
      if (managesBoard) {
        const ownsBoard = mayManageAsCreator && access.teamMember && access.canManage && !override;
        const ownsProject = access.projectOwner && allowed && override !== "檢視者";
        return result("owner", "inherited", access.teamMember, ownsBoard || ownsProject);
      }
      if (allowed) {
        const canEdit = override ? override === "編輯者" : access.canManage ||
          (!access.teamMember && await direct()==="guest-editor");
        return result(access.teamMember ? (canEdit ? "editor" : "viewer") : (canEdit ? "guest-editor" : "guest-viewer"),
          "inherited", false, access.projectOwner && canEdit);
      }
      // Preserve existing no-fallback rule for internal members with a restricted board.
      if (access.teamMember) return null;
    }
    // Existing explicit board guest grants do not grant access to the surrounding project.
    // Team members excluded by private-project ACL must not bypass via an old guest invitation.
    if (context.teamRole) return null;
    const role=await direct();
    return role ? result(role, "direct") : null;
  }
  async function directRole(connection,boardId,userId){
    if(!userId)return null;
    const [grants]=await connection.execute('SELECT role AS permission FROM board_members WHERE board_id = ? AND user_id = ? AND revoked_at IS NULL LIMIT 1',[boardId,userId]);
    return guestRole(grants[0]?.permission);
  }

  // Read only the requested board/member pairs, in bounded groups on the caller's
  // transaction. Keep the result aligned even for deleted boards and duplicate IDs.
  async function getBoardRoles(connection, subjects, details = false) {
    const roles = Array(subjects.length).fill(null);
    for (let start = 0; start < subjects.length; start += 100) {
      const pairs = subjects.slice(start, start + 100).map(({boardId, userId}) => [boardId, userId]);
      const [rows] = await connection.execute(
        `SELECT s.pos, s.userId, b.id, b.owner_user_id AS boardOwnerId, b.project_id AS projectId,
                b.direct_team_id AS directTeamId, b.created_by_user_id AS creatorId,
                t.id AS teamId, t.owner_user_id AS ownerId, tm.role AS teamRole,
                COALESCE(p.visibility,'Public') AS projectVisibility, p.owner_user_id AS projectOwnerId,
                pm.role AS projectRole, pm.source AS projectMemberSource,
                COALESCE(${accessModeStorage.expression}, ?) AS accessMode, r.is_allowed AS isAllowed,
                r.role_override AS permission, m.role AS directPermission
           FROM JSON_TABLE(?, '$[*]' COLUMNS (
             pos FOR ORDINALITY, boardId VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin PATH '$[0]',
             userId CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[1]'
           )) s
           JOIN boards b ON b.id=s.boardId AND b.deleted_at IS NULL
           LEFT JOIN projects p ON p.id=b.project_id
           LEFT JOIN teams t ON t.id=COALESCE(b.direct_team_id,p.team_id)
           LEFT JOIN team_members tm ON tm.team_id=t.id AND tm.user_id=s.userId
           LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=s.userId
           LEFT JOIN board_member_rules r ON r.board_id=b.id AND r.user_id=s.userId
           LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=s.userId AND m.revoked_at IS NULL
           ${accessModeStorage.join}`,
        [TEAM_ACCESS, JSON.stringify(pairs)],
      );
      for (const row of rows) {
        const index = start + row.pos - 1;
        const {boardId, userId, email} = subjects[index];
        if (!userId || userId !== row.userId || boardId !== row.id) continue;
        if (row.projectId == null && row.directTeamId == null) {
          roles[index] = row.boardOwnerId === userId ? 'owner' : guestRole(row.directPermission);
        } else if (row.teamId && normalizeEmail(email)) {
          roles[index] = await effectiveTeamRole(connection, boardId, userId, email, details, row);
        }
      }
    }
    return roles;
  }
  async function teamPermission(connection, boardId, userId, email, action) {
    if (action === 'board:delete') {
      return (await effectiveTeamRole(connection, boardId, userId, email, true))?.canDelete === true;
    }
    const role=await effectiveTeamRole(connection,boardId,userId,email);
    if(action==='board:read') return Boolean(role);
    if(action==='board:edit'||action==='workflow:execute')return ['owner','editor','guest-editor'].includes(role);
    if(action==='board:manage')return role==='owner';
    return false;
  }

  const adapter = {
    mode: "team",
    supportsPersonalBoards: true,
    supportsProjectBoards: true,
    revalidateReads: true,
    getBoardRoles,
    async getSession(executor, request) { return personal.getSession(executor ?? pool, request); },
    async authorizeProjectCreate(connection, { userId, email, projectId, teamId, action }) {
      if (action !== "board:create") return false;
      if (projectId == null) return Boolean(userId);
      if (!userId || !normalizeEmail(email)) return false;
      // Board creation/import and project deletion serialize on the same project row.
      const project = await readProjectContext(connection,projectId,userId,{lock:true});
      if (teamId != null && project?.teamId !== teamId) return false;
      return projectAccess(project,userId).canCreateBoard;
    },
    async getBoardRole(connection, { userId, email, anonymousSessionId, boardId }) {
      const [rows] = await connection.execute("SELECT project_id AS projectId, direct_team_id AS directTeamId FROM boards WHERE id = ? AND deleted_at IS NULL LIMIT 1", [boardId]);
      if (!rows.length) return null;
      if (rows[0].projectId == null && rows[0].directTeamId == null) {
        const owner = await personal.authorizeBoard(connection, { userId, anonymousSessionId, boardId, action: "board:manage" });
        if (owner) return "owner";
        const canEdit = await personal.authorizeBoard(connection, { userId, anonymousSessionId, boardId, action: "board:edit" });
        return canEdit ? "guest-editor" : directRole(connection,boardId,userId);
      }
      return effectiveTeamRole(connection,boardId,userId,email);
    },
    async authorizeBoard(connection, { userId, email, anonymousSessionId, boardId, action }) {
      const [rows] = await connection.execute(
        "SELECT project_id AS projectId, direct_team_id AS directTeamId FROM boards WHERE id = ? AND deleted_at IS NULL LIMIT 1",
        [boardId],
      );
      if (!rows.length) return false;
      if (rows[0].projectId == null && rows[0].directTeamId == null) {
        if(await personal.authorizeBoard(connection, { userId, anonymousSessionId, boardId, action }))return true;
        if(!userId||!['board:read','board:edit','workflow:execute'].includes(action))return false;
        const role=await directRole(connection,boardId,userId);
        return action==='board:read'?Boolean(role):role==='guest-editor';
      }
      return teamPermission(connection, boardId, userId, email, action);
    },
    async listBoards(connection, { userId, email, anonymousSessionId, projectId }) {
      const personalBoards = await personal.listBoards(connection, { userId, anonymousSessionId, projectId: projectId && "__team_project_only__" });
      if (!userId || !normalizeEmail(email)) return personalBoards;
      const projectFilter = projectId ? " AND b.project_id = ?" : "";
      const [rows] = await connection.execute(
        `SELECT b.id, b.project_id AS projectId, b.name, b.metadata_json AS metadata,
                b.revision, b.created_at AS createdAt, b.updated_at AS updatedAt,
                b.created_by_user_id AS creatorId, b.direct_team_id AS directTeamId, COALESCE(b.direct_team_id,p.team_id) AS teamId, t.name AS teamName, p.name AS projectName, t.owner_email AS ownerEmail, t.owner_user_id AS ownerId, tm.role AS teamRole
           FROM boards b LEFT JOIN projects p ON p.id = b.project_id
           JOIN teams t ON t.id = COALESCE(b.direct_team_id,p.team_id)
           LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ?
           LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=?
          WHERE b.deleted_at IS NULL AND (tm.user_id IS NOT NULL OR pm.user_id IS NOT NULL OR t.owner_user_id = ? OR b.created_by_user_id = ?)` + projectFilter + " ORDER BY b.updated_at DESC",
        [userId, userId, userId, userId, ...(projectId ? [projectId] : [])],
      );
      const [guestBoards] = await connection.execute(
        `SELECT b.id, b.project_id AS projectId, b.name, b.metadata_json AS metadata,
                b.revision, b.created_at AS createdAt, b.updated_at AS updatedAt,
                i.role AS guestPermission, b.created_by_user_id AS creatorId, b.direct_team_id AS directTeamId, COALESCE(b.direct_team_id,p.team_id) AS teamId, t.name AS teamName, p.name AS projectName
           FROM board_members i JOIN boards b ON b.id = i.board_id
           LEFT JOIN projects p ON p.id=b.project_id LEFT JOIN teams t ON t.id=COALESCE(b.direct_team_id,p.team_id)
          WHERE i.user_id = ? AND i.revoked_at IS NULL
            AND b.deleted_at IS NULL
            ORDER BY b.updated_at DESC`,
        [userId],
      );
      // A former external collaborator can subsequently become a team member.
      // Resolve the effective role once per board, using the same rules as direct GET.
      const candidates = new Map([...rows, ...guestBoards.filter(board => !projectId || board.projectId === projectId)]
        .map(board => [board.id, board]));
      const personalIds = new Set(personalBoards.map(board => board.id));
      const teamBoards = [...candidates.values()].filter(board => board.projectId || board.directTeamId || board.teamId);
      const permissions = await getBoardRoles(connection,
        teamBoards.map(board => ({ boardId: board.id, userId, email })), true);
      const accessById = new Map(teamBoards.map((board, index) => [board.id, permissions[index]]));
      const visible = [];
      for (const board of candidates.values()) {
        // Personal owners are already listed above; direct members get no move/delete rights.
        if(!board.projectId&&!board.directTeamId&&!board.teamId){
          if (personalIds.has(board.id)) continue;
          const role = guestRole(board.guestPermission);
          if(role)visible.push({...board,accessRole:role,isMine:false,isDirectShare:true,canMove:false,canDelete:false});
          continue;
        }
        const access = accessById.get(board.id);
        if (access?.role) visible.push({ ...board, accessRole: access.role, isMine: board.creatorId === userId, isDirectShare: access.source === "direct", canMove: access.canMove, canDelete: access.canDelete });
      }
      return [...personalBoards, ...visible];
    },
  };
  return adapter;
}
