import test from "node:test";
import assert from "node:assert/strict";
import { YjsPersistencePipeline, YjsPersistencePipelineError } from "../src/boardModules/yjsPersistencePipeline.js";
import { WebSocketQuotas } from '../src/webSocketQuotas.js';

const pause = delay => new Promise(resolve => setTimeout(resolve, delay));

test('direct pipeline callers cannot bypass the work quota and failed admission never persists', async () => {
  const quotas = new WebSocketQuotas({ jobs: 1 }); let release, writes = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const pipeline = new YjsPersistencePipeline({ quotas,
    async persist() { writes++; await gate; return { updateSeq: writes }; },
    async apply() {}, async broadcast() {},
  });
  const input = { boardId: 'board-a', update: new Uint8Array([1]), actor: { userId: 'a' } };
  const first = pipeline.submit(input);
  await assert.rejects(pipeline.submit(input), error => error.code === 'WS_QUOTA_EXCEEDED' && error.status === 503);
  assert.equal(writes, 1); assert.equal(quotas.snapshot().jobs, 1);
  release(); await first; assert.equal(quotas.snapshot().jobs, 0);
  await pipeline.submit(input); assert.equal(writes, 2);
});

test("Yjs updates persist, apply, and broadcast in order for one board", async () => {
  const events = [];
  const pipeline = new YjsPersistencePipeline({
    async persist({ update }) {
      events.push(`persist:${update}:start`);
      await pause(update === "one" ? 5 : 0);
      events.push(`persist:${update}:done`);
      return { updateSeq: update === "one" ? 1 : 2, duplicate: false };
    },
    async apply({ update }) { events.push(`apply:${update}`); },
    async broadcast({ update }) { events.push(`broadcast:${update}`); },
  });

  const results = await Promise.all([
    pipeline.submit({ boardId: "board-a", update: "one", actor: { userId: "test-user" } }),
    pipeline.submit({ boardId: "board-a", update: "two", actor: { userId: "test-user" } }),
  ]);

  assert.deepEqual(events, [
    "persist:one:start", "persist:one:done", "apply:one", "broadcast:one",
    "persist:two:start", "persist:two:done", "apply:two", "broadcast:two",
  ]);
  assert.deepEqual(results.map(result => [result.updateSeq, result.durable, result.applied, result.broadcast]), [
    [1, true, true, true], [2, true, true, true],
  ]);
});

test("MySQL persistence rejection prevents local apply and broadcast", async () => {
  const events = [];
  const denied = Object.assign(new Error("Board access denied."), { code: "BOARD_FORBIDDEN" });
  const pipeline = new YjsPersistencePipeline({
    async persist() { events.push("persist"); throw denied; },
    async apply() { events.push("apply"); },
    async broadcast() { events.push("broadcast"); },
  });

  await assert.rejects(
    pipeline.submit({ boardId: "board-a", update: new Uint8Array([1]), actor: { userId: "test-user" } }),
    error => error instanceof YjsPersistencePipelineError && error.stage === "persist" &&
      error.durable === false && error.applied === false && error.cause === denied,
  );
  assert.deepEqual(events, ["persist"]);
});

test("a retry re-applies a durable duplicate after local apply previously failed", async () => {
  let failApply = true;
  let persistCalls = 0;
  const applied = [];
  const broadcastEvents = [];
  const pipeline = new YjsPersistencePipeline({
    async persist() {
      persistCalls += 1;
      return { updateSeq: 7, duplicate: persistCalls > 1 };
    },
    async apply({ update }) {
      applied.push(update);
      if (failApply) throw new Error("Room document unavailable.");
    },
    async broadcast({ update }) { broadcastEvents.push(update); },
  });
  const input = { boardId: "board-a", update: new Uint8Array([7]), actor: { userId: "test-user" } };

  await assert.rejects(
    pipeline.submit(input),
    error => error instanceof YjsPersistencePipelineError && error.stage === "apply" &&
      error.durable === true && error.applied === false,
  );
  assert.deepEqual(broadcastEvents, []);

  failApply = false;
  const retry = await pipeline.submit(input);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.durable, true);
  assert.equal(retry.applied, true);
  assert.equal(retry.broadcast, true);
  assert.equal(persistCalls, 2);
  assert.equal(applied.length, 2);
  assert.equal(broadcastEvents.length, 1);
});

test("broadcast failure reports the update as durable and locally applied", async () => {
  const pipeline = new YjsPersistencePipeline({
    async persist() { return { updateSeq: 1, duplicate: false }; },
    async apply() {},
    async broadcast() { throw new Error("Room transport unavailable."); },
  });

  await assert.rejects(
    pipeline.submit({ boardId: "board-a", update: new Uint8Array([1]), actor: { userId: "test-user" } }),
    error => error instanceof YjsPersistencePipelineError && error.stage === "broadcast" &&
      error.durable === true && error.applied === true,
  );
});
