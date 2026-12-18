import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "playwright";
import { db, LIVE } from "./board-lock-support.mjs";

// Test the actual write API independently of the editor's disabled controls.
test("MySQL rejects a viewer graph change even with current revisions", async (t) => {
  const { id, guests } = db("seed");
  const viewer = await request.newContext({
    baseURL: LIVE,
    maxRedirects: 0,
    extraHTTPHeaders: {
      Origin: LIVE,
      Cookie: "overdrive_account_session=" + guests[1].token,
    },
  });
  t.after(() => viewer.dispose());
  const path = "/backend/api/boards/" + id;
  const read = await viewer.get(path);
  assert.equal(read.status(), 200);
  const { board, graph, moduleRevisions } = await read.json();
  assert.match(board.accessRole, /^(guest-)?viewer$/);
  const before = db("audit", id);
  graph.nodes[0].position.x += 50;
  const write = await viewer.put(path, { data: { graph, moduleRevisions } });
  assert.deepEqual(db("audit", id), before);
  console.log(
    "Viewer PUT left the graph, comments, revisions, projections and Yjs journal/snapshots unchanged",
  );
  assert.equal(write.status(), 403, await write.text());
});
