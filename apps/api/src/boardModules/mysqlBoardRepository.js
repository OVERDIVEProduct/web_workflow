import { checkBoardName, prepareNameWrite } from '../resourceNames.js';
import { diagnostic } from "../diagnostics/log.js";
import { randomUUID } from "node:crypto";
import { invalidBoardId, revisionConflict } from "./errors.js";
import { TRIGGER_MODULE, automaticStart, changesAutomation, pauseTrigger, removeTrigger, triggerState, writeTrigger } from './triggerState.js';

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const BOARD_ID = new RegExp(`^(?:board-(?:${UUID}|[0-9]{10,16}-[a-z0-9]+)|${UUID})$`, "i");
export function isBoardId(value) { return typeof value === "string" && BOARD_ID.test(value); }

export class MysqlBoardRepository {
  constructor(pool) { this.pool = pool; }

  async transaction(work, { nameWrite = false, webhookPath } = {}) {
    const started=performance.now();
    let connection, locked = false;
    try {
      connection = await this.pool.getConnection();
      const waitMs = performance.now() - started;
      if (waitMs > 250) diagnostic("database.pool_wait", { durationMs: waitMs }, "warn");
      if (nameWrite) await prepareNameWrite(connection);
      // Serialize competing path reservations across processes BEFORE taking
      // the REPEATABLE READ snapshot. Releases only after commit/rollback.
      if (webhookPath) {
        const [[row]] = await connection.execute(
          "SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':webhook:', ?), 256), 2) AS acquired", [webhookPath]);
        locked = row.acquired === 1;
        if (!locked) throw new Error('Webhook reservation unavailable');
      }
      await connection.beginTransaction();
      const value = await work(connection);
      await connection.commit();
      const durationMs=performance.now()-started;
      if(durationMs>1000)diagnostic("database.transaction_slow",{durationMs},"warn");
      return value;
    } catch (error) {
      diagnostic(connection ? "database.transaction_error" : "database.pool_acquire_error",
        {code:error.code,status:error.status,durationMs:performance.now()-started},"warn");
      try { await connection?.rollback(); } catch { /* preserve the original transaction error */ }
      throw error;
    } finally {
      if (locked) {
        try {
          await connection.execute("SELECT RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':webhook:', ?), 256))", [webhookPath]);
        } catch {
          // A pooled connection must never retain a named lock.
          connection.destroy();
          connection = undefined;
        }
      }
      connection?.release();
    }
  }

  async boardExists(executor, boardId) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const [rows] = await executor.execute("SELECT id FROM boards WHERE id = ? AND deleted_at IS NULL", [boardId]);
    return rows.length > 0;
  }

  async createBoard(connection, { id = `board-${randomUUID()}`, projectId, createdByUserId, name, metadata = {} }) {
    if (!isBoardId(id)) throw invalidBoardId();
    await checkBoardName(connection, projectId, createdByUserId, name);
    await connection.execute(
      "INSERT INTO boards (id, project_id, created_by_user_id, name, metadata_json, owner_user_id) VALUES (?, ?, ?, ?, ?, ?)",
      [id, projectId, createdByUserId, name, JSON.stringify(metadata), projectId == null ? createdByUserId : null],
    );
    if (createdByUserId) await connection.execute(
      "UPDATE user_accounts SET onboarding_stage=CASE onboarding_stage WHEN 'waiting' THEN 'editor' WHEN 'home_skip_wait' THEN 'skip_editor' END WHERE id=? AND onboarding_stage IN ('waiting','home_skip_wait')", [createdByUserId],
    );
    return { id, revision: 1 };
  }

  async listBoards(executor, { projectId, anonymousOnly = false } = {}) {
    const params = [];
    let where = "deleted_at IS NULL";
    if (anonymousOnly) where += " AND project_id IS NULL AND direct_team_id IS NULL AND created_by_user_id IS NULL";
    if (projectId) { where += " AND project_id = ?"; params.push(projectId); }
    const [rows] = await executor.execute(
      `SELECT id, project_id AS projectId, name, metadata_json AS metadata, revision,
              created_at AS createdAt, updated_at AS updatedAt
       FROM boards WHERE ${where} ORDER BY updated_at DESC, id`, params,
    );
    return rows.map(row => ({ ...row, metadata: typeof row.metadata === "string" ? JSON.parse(row.metadata) : row.metadata }));
  }

  async renameBoard(connection, boardId, name) {
    const [result] = await connection.execute(
      "UPDATE boards SET name = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL", [name, boardId],
    );
    return result.affectedRows === 1;
  }

  async updateBoardSettings(connection, boardId, name, description, priority) {
    const [rows] = await connection.execute("SELECT metadata_json FROM boards WHERE id = ? AND deleted_at IS NULL FOR UPDATE", [boardId]);
    if (!rows.length) return false;
    const metadata = typeof rows[0].metadata_json === 'string' ? JSON.parse(rows[0].metadata_json) : rows[0].metadata_json;
    await connection.execute("UPDATE boards SET name = ?, metadata_json = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL", [name, JSON.stringify({ ...metadata, description, priority }), boardId]);
    return true;
  }

  async softDeleteBoard(connection, boardId) {
    const [result] = await connection.execute(
      "UPDATE boards SET deleted_at = CURRENT_TIMESTAMP, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL", [boardId],
    );
    return result.affectedRows === 1;
  }

  revokeAutomation(connection, boardId) {
    return removeTrigger(connection, boardId);
  }

  async lockBoard(connection, boardId) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const [rows] = await connection.execute(
      "SELECT id, project_id, name, metadata_json, revision, direct_team_id, owner_user_id, created_by_user_id FROM boards WHERE id = ? AND deleted_at IS NULL FOR UPDATE", [boardId],
    );
    return rows[0] ?? null;
  }

  async listModules(connection, boardId) {
    const [rows] = await connection.execute(
      "SELECT module_type AS type, schema_version AS schemaVersion, revision, data_json AS data FROM board_modules WHERE board_id = ? AND module_type <> ? ORDER BY module_type",
      [boardId, TRIGGER_MODULE],
    );
    const modules = rows.map(row => ({ ...row, data: typeof row.data === "string" ? JSON.parse(row.data) : row.data }));
    const workflow = await this.getWorkflow(connection, boardId);
    if (workflow) modules.push({ type: "workflow", schemaVersion: workflow.schemaVersion, revision: workflow.revision, data: workflow.data });
    return modules;
  }

  async getModule(connection, boardId, type) {
    if (type === "workflow") return this.getWorkflow(connection, boardId);
    const [rows] = await connection.execute(
      "SELECT schema_version AS schemaVersion, revision, data_json AS data FROM board_modules WHERE board_id = ? AND module_type = ?",
      [boardId, type],
    );
    const row = rows[0];
    return row ? { ...row, data: typeof row.data === "string" ? JSON.parse(row.data) : row.data } : null;
  }

  async saveModule(connection, { boardId, type, schemaVersion, data, expectedRevision, updatedByUserId }) {
    if (type === "workflow") return this.saveWorkflow(connection, { boardId, schemaVersion, data, expectedRevision, updatedByUserId });
    const current = await this.getModule(connection, boardId, type);
    const revision = current?.revision ?? 0;
    if (revision !== expectedRevision) throw revisionConflict();
    const nextRevision = revision + 1;
    if (current) {
      const [result] = await connection.execute(
        `UPDATE board_modules SET schema_version = ?, data_json = ?, revision = ?, updated_by_user_id = ?
         WHERE board_id = ? AND module_type = ? AND revision = ?`,
        [schemaVersion, JSON.stringify(data), nextRevision, updatedByUserId, boardId, type, revision],
      );
      if (result.affectedRows !== 1) throw revisionConflict();
    } else {
      await connection.execute(
        "INSERT INTO board_modules (board_id, module_type, schema_version, data_json, revision, updated_by_user_id) VALUES (?, ?, ?, ?, ?, ?)",
        [boardId, type, schemaVersion, JSON.stringify(data), nextRevision, updatedByUserId],
      );
    }
    await connection.execute("UPDATE boards SET revision = revision + 1 WHERE id = ?", [boardId]);
    return nextRevision;
  }

  async linkWorkflow(connection, boardId, workflowId) {
    const [result] = await connection.execute("UPDATE workflows SET board_id = ? WHERE id = ? AND (board_id IS NULL OR board_id = ?)", [boardId, workflowId, boardId]);
    if (result.affectedRows !== 1) throw new Error("Workflow could not be associated with this board.");
  }

  async getWorkflow(connection, boardId) {
    const [rows] = await connection.execute(
      "SELECT id, board_id AS boardId, schema_version AS schemaVersion, revision, graph_json AS data FROM workflows WHERE board_id = ? OR (id = ? AND board_id IS NULL) LIMIT 1",
      [boardId, boardId],
    );
    const row = rows[0];
    return row ? { ...row, data: typeof row.data === "string" ? JSON.parse(row.data) : row.data } : null;
  }

  async saveWorkflow(connection, { boardId, schemaVersion, data, expectedRevision, updatedByUserId }) {
    const current = await this.getWorkflow(connection, boardId);
    const revision = current?.revision ?? 0;
    if (revision !== expectedRevision) throw revisionConflict();
    const nextRevision = revision + 1;
    if (current) {
      if (changesAutomation(current.data, data)) {
        const next = automaticStart(data);
        const previous = automaticStart(current.data);
        // Keep a stable endpoint only while editing the same Webhook node.
        // A schedule or a change of trigger type requires fresh activation.
        if (next?.type !== 'webhookTrigger' || previous.type !== next.type || previous.id !== next.id) {
          await removeTrigger(connection, boardId);
        } else {
          const state = triggerState((await this.getModule(connection, boardId, TRIGGER_MODULE))?.data);
          if (state) await writeTrigger(connection, boardId, pauseTrigger(state));
        }
      }
      const [result] = await connection.execute(
        `UPDATE workflows SET board_id = ?, graph_json = ?, schema_version = ?, revision = ?, updated_by_user_id = ?
         WHERE id = ? AND revision = ?`,
        [boardId, JSON.stringify(data), schemaVersion, nextRevision, updatedByUserId, current.id, revision],
      );
      if (result.affectedRows !== 1) throw revisionConflict();
    } else {
      await connection.execute(
        `INSERT INTO workflows (id, board_id, name, graph_json, schema_version, revision, updated_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [boardId, boardId, "未命名工作流程", JSON.stringify(data), schemaVersion, nextRevision, updatedByUserId],
      );
    }
    await connection.execute("UPDATE boards SET revision = revision + 1 WHERE id = ?", [boardId]);
    return nextRevision;
  }
}
