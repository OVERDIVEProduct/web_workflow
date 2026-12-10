import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MysqlBoardRepository } from "../src/boardModules/mysqlBoardRepository.js";

test("Board list excludes soft-deleted rows and supports a parameterized project filter", async () => {
  const calls = [];
  const repository = new MysqlBoardRepository({});
  const executor = { async execute(sql, params) {
    calls.push({ sql, params });
    return [[{ id: "board-a", projectId: "project-a", name: "A", metadata: '{"settings":{}}', revision: 4 }]];
  } };
  const boards = await repository.listBoards(executor, { projectId: "project-a" });
  assert.deepEqual(boards[0].metadata, { settings: {} });
  assert.match(calls[0].sql, /deleted_at IS NULL/);
  assert.match(calls[0].sql, /project_id = \?/);
  assert.deepEqual(calls[0].params, ["project-a"]);
});

test("Board rename and delete are soft updates and never issue a hard delete", async () => {
  const calls = [];
  const repository = new MysqlBoardRepository({});
  const connection = { async execute(sql, params) { calls.push({ sql, params }); return [{ affectedRows: 1 }]; } };
  assert.equal(await repository.renameBoard(connection, "board-a", "Renamed"), true);
  assert.equal(await repository.softDeleteBoard(connection, "board-a"), true);
  assert.match(calls[0].sql, /UPDATE boards SET name = \?, revision = revision \+ 1/);
  assert.match(calls[1].sql, /SET deleted_at = CURRENT_TIMESTAMP/);
  assert.ok(calls.every(call => /^UPDATE boards/.test(call.sql)));
  assert.ok(calls.every(call => !/\b(?:DELETE|DROP|TRUNCATE)\b/i.test(call.sql)));
});

test("anonymous attribution migration only relaxes the existing Board creator column", async () => {
  const sql = await readFile(new URL("../../../mysql/development/anonymous_dev.sql", import.meta.url), "utf8");
  assert.match(sql, /ALTER TABLE boards\s+MODIFY COLUMN created_by_user_id CHAR\(36\).*NULL/s);
  assert.doesNotMatch(sql, /DROP|TRUNCATE|DELETE FROM|CREATE TABLE/i);
  assert.doesNotMatch(sql, /workflow_runs|board_modules|workflows/i);
});
