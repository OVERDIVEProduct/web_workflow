import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import mysql from "mysql2/promise";
import { createMysqlPoolOptions } from "../src/mysqlConfig.js";
import { BoardPersistenceError, createBoardPersistenceService, isBoardId } from "../src/boardModules/index.js";

import { verifyBackfillSchema } from "./commentBackfillSchema.js";

const transient = new Set(["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "PROTOCOL_CONNECTION_LOST", "ECONNRESET", "ETIMEDOUT"]);
const maxRetries = 3;
const safeCode = error => typeof error?.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "SYSTEM_ERROR";
let interrupted = false;
process.once("SIGINT", () => { interrupted = true; });
process.once("SIGTERM", () => { interrupted = true; });

async function processBoard(service, boardId, apply, evidence) {
  const start = performance.now();
  let retries = 0;
  let confirming = false;
  while (!interrupted) {
    try {
      const result = await service.reconcileHistoricalComments(boardId, { apply, confirmCommit: confirming, evidence });
      if (confirming && result.status === "skipped") {
        throw new BoardPersistenceError("HISTORY_COMMIT_UNKNOWN", "Board is unavailable during commit verification.", 503);
      }
      if (confirming && !result.activated) {
        confirming = false;
        continue;
      }
      return { boardId, ...result, retries, elapsedMs: performance.now() - start };
    } catch (error) {
      const code = safeCode(error);
      if (code === "HISTORY_COMMIT_UNKNOWN" && !confirming) confirming = true;
      else if (!transient.has(code)) {
        if (confirming) throw new BoardPersistenceError("HISTORY_COMMIT_UNKNOWN", "Could not verify the commit.", 503);
        if (!(error instanceof BoardPersistenceError && error.status < 500)) throw error;
        return { boardId, status: "failed", code, issues: error.issues ?? [], retries,
          elapsedMs: performance.now() - start, next: "Review the stored sources and retry after resolving the reported discrepancy." };
      }
      if (retries === maxRetries) {
        if (confirming) throw new BoardPersistenceError("HISTORY_COMMIT_UNKNOWN", "Could not verify the commit.", 503);
        if (!["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(code)) throw error;
        return { boardId, status: "failed", code, retries, elapsedMs: performance.now() - start,
          next: "Stop competing writers and retry." };
      }
      await delay(100 * ++retries);
    }
  }
  if (confirming) throw new BoardPersistenceError("HISTORY_COMMIT_UNKNOWN", "Interrupted before commit verification.", 503);
  return { boardId, status: "unprocessed", retries, elapsedMs: performance.now() - start };
}

async function run() {
  const { values } = parseArgs({ options: {
    board: { type: "string" }, all: { type: "boolean" }, apply: { type: "boolean" },
    evidence: { type: "string" }, "writers-stopped": { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.error("Usage: npm run comments:backfill --workspace api -- (--board BOARD_ID | --all) [--evidence FILE] [--apply --writers-stopped]");
    return;
  }
  if (Boolean(values.board) === Boolean(values.all) || (values.board && !isBoardId(values.board)) ||
      (Boolean(values.apply) !== Boolean(values["writers-stopped"]))) {
    throw new BoardPersistenceError("INVALID_ARGUMENTS", "Use --help for the required arguments.");
  }
  const evidence = new Map();
  if (values.evidence) {
    const manifest = JSON.parse(await readFile(values.evidence, "utf8"));
    if (manifest?.version !== 1 || !Array.isArray(manifest.boards)) {
      throw new BoardPersistenceError("HISTORY_EVIDENCE_INVALID", "Expected a version 1 history evidence manifest.");
    }
    for (const row of manifest.boards) {
      if (!isBoardId(row?.boardId) || evidence.has(row.boardId) ||
          !Number.isSafeInteger(row.boardRevision) || row.boardRevision < 1 ||
          !Number.isSafeInteger(row.throughUpdateSeq) || row.throughUpdateSeq < 0 ||
          typeof row.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(row.sha256)) {
        throw new BoardPersistenceError("HISTORY_EVIDENCE_INVALID", "Invalid or repeated board evidence.");
      }
      evidence.set(row.boardId, row);
    }
  }
  const pool = mysql.createPool(createMysqlPoolOptions());
  const service = createBoardPersistenceService(pool);
  let systemError;
  let failed = false;
  let current;
  let lastReportedBoardId;
  let target;
  let detail;
  let total = 0;
  // Emit JSON incrementally so an entire batch of reports does not stay in memory.
  process.stdout.write('{"boards":[');
  function emit(result) {
    process.stdout.write((total++ ? "," : "") + JSON.stringify(result));
    console.error(result.boardId, result.status, result.code ?? "");
    lastReportedBoardId = result.boardId;
    current = undefined;
  }
  try {
    target = await verifyBackfillSchema(pool);
    console.error(`Target: ${target.schemaName} on ${target.serverHost}:${target.serverPort} (MySQL ${target.version})`);
    if (values.board) {
      current = values.board;
      const result = await processBoard(service, current, values.apply, evidence.get(current));
      emit(result);
      failed = result.status === "failed";
    } else {
      let cursor = "";
      while (!interrupted) {
        const [rows] = await pool.execute(
          `SELECT b.id FROM boards b LEFT JOIN board_comment_projection_state s ON s.board_id = b.id
           WHERE b.deleted_at IS NULL AND s.board_id IS NULL AND b.id > ? ORDER BY b.id LIMIT 100`, [cursor],
        );
        if (!rows.length) break;
        for (const row of rows) {
          current = row.id;
          const result = await processBoard(service, current, values.apply, evidence.get(current));
          emit(result);
          failed ||= result.status === "failed";
          if (interrupted) break;
        }
        cursor = rows.at(-1).id;
      }
    }
  } catch (error) {
    systemError = safeCode(error);
    if (systemError === "HISTORY_SCHEMA_INVALID") detail = error.message;
    if (current) emit({ boardId: current, status: systemError === "HISTORY_COMMIT_UNKNOWN" ? "commit-unknown" : "unprocessed", code: systemError });
  } finally {
    try { await pool.end(); }
    catch (error) { systemError ??= safeCode(error); }
    process.stdout.write(`],"summary":${JSON.stringify({ total, failed, interrupted, systemError, lastReportedBoardId, target, detail })}}\n`);
    process.exitCode = systemError ? 2 : failed || interrupted ? 1 : 0;
  }
}

try { await run(); }
catch (error) {
  console.error(safeCode(error));
  process.exitCode = 2;
}
