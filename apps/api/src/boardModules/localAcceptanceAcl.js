const ACCEPTANCE_MARKER = "OVERDRIVE_V41_LOCAL_ACCEPTANCE_V1";
const ACCEPTANCE_ORIGIN = "http://127.0.0.1:5178";
const SEED_BOARD_KEYS = new Map([
  ["board-00000000-4100-4000-8000-000000000001", "empty"],
  ["board-00000000-4100-4000-8000-000000000002", "canvas"],
  ["board-00000000-4100-4000-8000-000000000003", "workflow-basic"],
  ["board-00000000-4100-4000-8000-000000000004", "workflow-advanced"],
  ["board-00000000-4100-4000-8000-000000000005", "mixed"],
]);

const ACCOUNT_ROLES = new Map([
  ["v41-seed-owner@example.test", "owner"],
  ["v41-seed-editor@example.test", "editor"],
  ["v41-seed-viewer@example.test", "viewer"],
]);

function parseBoardIds(value) {
  let ids;
  try { ids = JSON.parse(value ?? ""); } catch { throw new Error("Local acceptance board ID allowlist is invalid JSON."); }
  if (!Array.isArray(ids) || ids.length !== 5 || ids.some(id => typeof id !== "string" || !/^board-[0-9a-f-]{36}$/i.test(id)) || new Set(ids).size !== 5) {
    throw new Error("Local acceptance requires exactly five unique cloned Board IDs.");
  }
  return new Set(ids);
}

function assertLocalAcceptanceProcess(service, env) {
  const loopback = new Set(["127.0.0.1", "localhost", "::1"]);
  if (env.NODE_ENV === "production" || env.OVERDRIVE_LOCAL_ACCEPTANCE !== "1" ||
      env.OVERDRIVE_ACCEPTANCE_INSTANCE !== "v41-browser-loopback" ||
      !loopback.has(env.MYSQL_HOST) || env.MYSQL_DATABASE !== "overdrive" || Number(env.MYSQL_PORT) !== 3306 ||
      !env.COMPUTERNAME || env.V41_EXPECTED_MYSQL_HOSTNAME !== env.COMPUTERNAME) {
    throw new Error("Refusing to enable local acceptance ACL outside its dedicated loopback development process.");
  }
  if (service === "api" && (env.API_BIND_HOST !== "127.0.0.1" || Number(env.PORT) !== 8878 || env.API_CORS_ORIGIN !== ACCEPTANCE_ORIGIN)) {
    throw new Error("Local acceptance API must bind to 127.0.0.1:8878 and allow only the local acceptance browser origin.");
  }
  if (service === "execution" && (env.EXECUTION_BIND_HOST !== "127.0.0.1" || Number(env.API_PORT) !== 3008 || env.EXECUTION_ALLOWED_ORIGINS !== ACCEPTANCE_ORIGIN)) {
    throw new Error("Local acceptance execution API must bind to 127.0.0.1:3008 and allow only the local acceptance browser origin.");
  }
  if (!["api", "execution"].includes(service)) throw new Error("Unknown local acceptance process type.");
}

export function createLocalAcceptanceAclAdapter(pool, service, env = process.env) {
  if (env.OVERDRIVE_LOCAL_ACCEPTANCE !== "1") return null;
  assertLocalAcceptanceProcess(service, env);
  const boardIds = parseBoardIds(env.OVERDRIVE_ACCEPTANCE_BOARD_IDS);

  return Object.freeze({
    mode: "loopback-test-only",
    boardIds,
    async authorizeBoard(connection, { userId, boardId, action }) {
      if (typeof userId !== "string" || typeof boardId !== "string") return false;
      const [rows] = await connection.execute(
        `SELECT u.email, b.project_id AS projectId, b.metadata_json AS metadata
         FROM boards b
         JOIN user_accounts u ON u.id = ?
         WHERE b.id = ? AND b.deleted_at IS NULL`,
        [userId, boardId],
      );
      if (!rows[0]) return false;
      if (!boardIds.has(boardId)) {
        if (typeof rows[0].projectId !== "string" || !/^v41-acceptance-[0-9a-f-]{36}$/i.test(rows[0].projectId)) return false;
        const [projectRows] = await connection.execute(
          `SELECT 1 FROM boards seed WHERE seed.id IN (${[...boardIds].map(() => "?").join(",")})
           AND seed.project_id = ? AND seed.deleted_at IS NULL
           AND JSON_UNQUOTE(JSON_EXTRACT(seed.metadata_json, '$.localAcceptance.marker')) = ? LIMIT 1`,
          [...boardIds, rows[0].projectId, ACCEPTANCE_MARKER],
        );
        if (!projectRows.length) return false;
      }
      const metadata = typeof rows[0].metadata === "string" ? JSON.parse(rows[0].metadata) : rows[0].metadata;
      const fixture = metadata?.localAcceptance;
      if (boardIds.has(boardId) && (fixture?.marker !== ACCEPTANCE_MARKER || typeof fixture.runId !== "string" || !fixture.runId || !SEED_BOARD_KEYS.has(fixture.sourceBoardId) ||
          fixture.seedKey !== SEED_BOARD_KEYS.get(fixture.sourceBoardId))) return false;
      const role = ACCOUNT_ROLES.get(String(rows[0].email).toLowerCase());
      if (role === "owner" || role === "editor") return ["board:read", "board:edit", "workflow:execute"].includes(action);
      return role === "viewer" && action === "board:read";
    },
    async authorizeProjectCreate(connection, { userId, projectId, action }) {
      if (action !== "board:create" || typeof userId !== "string" ||
          typeof projectId !== "string" || !/^v41-acceptance-[0-9a-f-]{36}$/i.test(projectId)) return false;
      const [rows] = await connection.execute(
        `SELECT 1 FROM boards seed
         JOIN user_accounts u ON u.id = ?
         WHERE seed.id IN (${[...boardIds].map(() => "?").join(",")})
           AND seed.project_id = ? AND seed.deleted_at IS NULL
           AND JSON_UNQUOTE(JSON_EXTRACT(seed.metadata_json, '$.localAcceptance.marker')) = ?
           AND LOWER(u.email) IN (?, ?) LIMIT 1`,
        [userId, ...boardIds, projectId, ACCEPTANCE_MARKER,
          "v41-seed-owner@example.test", "v41-seed-editor@example.test"],
      );
      return rows.length > 0;
    },
  });
}

export const localAcceptanceMarker = ACCEPTANCE_MARKER;
export const localAcceptanceOrigin = ACCEPTANCE_ORIGIN;
