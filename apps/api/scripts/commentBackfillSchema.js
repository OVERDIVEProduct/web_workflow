import { BoardPersistenceError } from "../src/boardModules/errors.js";
import { commentColumns } from "../src/boardModules/commentProjection.js";

const requirements = {
  boards: "id project_id name metadata_json revision deleted_at",
  board_modules: "board_id module_type schema_version revision data_json",
  workflows: "id board_id schema_version revision graph_json",
  user_accounts: "id",
  board_yjs_snapshots: "board_id through_update_seq state_update state_vector revision",
  board_yjs_updates: "board_id update_seq update_hash update_data",
  comments: [...commentColumns, "root_comment_id", "reply_root_id"].join(" "),
  board_comment_projection_state: "board_id board_revision through_update_seq activated_at",
};

export async function verifyBackfillSchema(pool) {
  const invalid = detail => new BoardPersistenceError("HISTORY_SCHEMA_INVALID", detail, 503);
  const [[target]] = await pool.query("SELECT DATABASE() AS schemaName, @@hostname AS serverHost, @@port AS serverPort, @@version AS version");
  if (target.schemaName !== "overdrive" || !/^8\.4\./.test(target.version)) throw invalid("The maintenance target must be an upgraded overdrive schema on MySQL 8.4.");
  const names = Object.keys(requirements);
  const params = names.map(() => "?").join(", ");
  const [columns] = await pool.execute(
    `SELECT t.TABLE_NAME AS tbl, t.ENGINE AS engine, c.COLUMN_NAME AS col, c.COLLATION_NAME AS collationName, c.EXTRA AS extra
     FROM information_schema.TABLES t JOIN information_schema.COLUMNS c USING (TABLE_SCHEMA, TABLE_NAME)
     WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME IN (${params})`, names);
  for (const [table, required] of Object.entries(requirements)) {
    if (!required.split(" ").every(col => columns.some(row => row.tbl === table && row.col === col && row.engine === "InnoDB"))) {
      throw invalid(`Missing required InnoDB table or column: ${table}.`);
    }
  }
  for (const [table, required] of [
    ["boards", ["id"]], ["comments", ["board_id","comment_id","thread_id","root_comment_id","reply_root_id"]],
    ["board_comment_projection_state", ["board_id"]],
  ]) {
    for (const col of required) {
      const row = columns.find(entry => entry.tbl === table && entry.col === col);
      if (row.collationName !== "ascii_bin" ||
          (["root_comment_id", "reply_root_id"].includes(col) && row.extra !== "STORED GENERATED")) {
        throw invalid(`Unexpected key definition: ${table}.${col}.`);
      }
    }
  }
  const [indexes] = await pool.execute(
    `SELECT TABLE_NAME AS tbl, INDEX_NAME AS idx, NON_UNIQUE AS nonUnique,
       GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
     FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${params})
       AND IS_VISIBLE = 'YES' AND SUB_PART IS NULL GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE`, names);
  for (const [table, cols, unique] of [
    ["boards", "id", true], ["board_modules", "board_id,module_type", true],
    ["workflows", "board_id", true], ["board_yjs_snapshots", "board_id", true],
    ["board_yjs_updates", "board_id,update_seq", false], ["board_yjs_updates", "board_id,update_hash", true],
    ["comments", "board_id,comment_id", true], ["comments", "board_id,root_comment_id", true],
    ["comments", "board_id,thread_id,created_at_ms,comment_id", false],
    ["board_comment_projection_state", "board_id", true],
  ]) {
    if (!indexes.some(row => row.tbl === table && row.cols === cols && (!unique || !Number(row.nonUnique)))) {
      throw invalid(`Missing required index: ${table}(${cols}).`);
    }
  }
  const [keys] = await pool.query(
    `SELECT k.TABLE_NAME AS tbl, k.REFERENCED_TABLE_NAME AS parent, r.DELETE_RULE AS onDelete,
       r.UPDATE_RULE AS onUpdate,
       GROUP_CONCAT(CONCAT(k.COLUMN_NAME, ':', k.REFERENCED_COLUMN_NAME) ORDER BY k.ORDINAL_POSITION) AS cols
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
       AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
     WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_SCHEMA = DATABASE()
     GROUP BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.REFERENCED_TABLE_NAME, r.DELETE_RULE, r.UPDATE_RULE`);
  for (const [table, parent, cols, rule] of [
    ["board_modules","boards","board_id:id","CASCADE"], ["workflows","boards","board_id:id","RESTRICT"],
    ["board_yjs_snapshots","boards","board_id:id","CASCADE"], ["board_yjs_updates","boards","board_id:id","CASCADE"],
    ["comments","boards","board_id:id","RESTRICT"], ["comments","user_accounts","user_account_id:id","SET NULL"],
    ["comments","comments","board_id:board_id,reply_root_id:root_comment_id","RESTRICT"],
    ["board_comment_projection_state","boards","board_id:id","CASCADE"],
  ]) {
    const restrict = value => value === "NO ACTION" ? "RESTRICT" : value;
    if (!keys.some(row => row.tbl === table && row.parent === parent && row.cols === cols &&
        restrict(row.onDelete) === rule && restrict(row.onUpdate) === "RESTRICT")) {
      throw invalid(`Missing required foreign key: ${table} → ${parent} (${cols}).`);
    }
  }
  return target;
}
