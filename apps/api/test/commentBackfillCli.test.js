import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = new URL("../scripts/backfillComments.js", import.meta.url);
const errors = new URL("../src/boardModules/errors.js", import.meta.url);
const first = "board-11111111-1111-4111-8111-111111111111";
const second = "board-22222222-2222-4222-8222-222222222222";

function runScenario(scenario) {
  const replacements = {
    "mysql2/promise": `
      let read = false;
      export default { createPool: () => ({
        async execute() {
          if (read) return [[]];
          read = true;
          return [[{ id: ${JSON.stringify(first)} }, { id: ${JSON.stringify(second)} }]];
        },
        async end() {}
      }) };
    `,
    "../src/boardModules/index.js": `
      import { BoardPersistenceError } from ${JSON.stringify(errors.href)};
      export { BoardPersistenceError };
      export const isBoardId = () => true;
      export const createBoardPersistenceService = () => ({
        async reconcileHistoricalComments(id) {
          if (id === ${JSON.stringify(first)}) return { status: "checked", activated: false };
          switch (${JSON.stringify(scenario)}) {
            case "failure": throw new BoardPersistenceError("HISTORY_INCOMPLETE", "private details", 409);
            case "unknown": throw new BoardPersistenceError("HISTORY_COMMIT_UNKNOWN", "private details", 503);
            case "system": throw Object.assign(new Error("private details"), { code: "ER_TEST_FAILURE" });
            default: return { status: "checked", activated: false };
          }
        }
      });
    `,
    "./commentBackfillSchema.js": `
      export const verifyBackfillSchema = async () => ({
        schemaName: "test-double", serverHost: "no-database", serverPort: 0, version: "8.4.test"
      });
    `,
  };
  const hook = `
    import { registerHooks } from "node:module";
    const sources = ${JSON.stringify(replacements)};
    registerHooks({ resolve(specifier, context, nextResolve) {
      if (context.parentURL === ${JSON.stringify(cli.href)} && Object.hasOwn(sources, specifier)) {
        return { url: "data:text/javascript," + encodeURIComponent(sources[specifier]), shortCircuit: true };
      }
      return nextResolve(specifier, context);
    } });
  `;
  const child = spawnSync(process.execPath, [
    "--import", "data:text/javascript," + encodeURIComponent(hook), fileURLToPath(cli), "--all",
  ], { encoding: "utf8", timeout: 10_000 });
  assert.ifError(child.error);
  assert.equal(child.signal, null, child.stderr);
  assert.doesNotMatch(child.stdout + child.stderr, /private details/);
  return { status: child.status, ...JSON.parse(child.stdout) };
}

for (const [scenario, status, boardStatus, systemError] of [
  ["success", 0, "checked", undefined],
  ["failure", 1, "failed", undefined],
  ["unknown", 2, "commit-unknown", "HISTORY_COMMIT_UNKNOWN"],
  ["system", 2, "unprocessed", "ER_TEST_FAILURE"],
]) {
  test(`backfill CLI reports ${scenario} with exit code ${status} without a database`, () => {
    const report = runScenario(scenario);
    assert.equal(report.status, status);
    assert.deepEqual(report.boards.map(({ boardId, status }) => [boardId, status]), [
      [first, "checked"], [second, boardStatus],
    ]);
    assert.equal(report.summary.total, 2);
    assert.equal(report.summary.lastReportedBoardId, second);
    assert.equal(report.summary.systemError, systemError);
    assert.equal(report.summary.failed, scenario === "failure");
  });
}
