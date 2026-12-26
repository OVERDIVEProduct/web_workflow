import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { setImmediate as settle } from 'node:timers/promises';
import { createWorkflowTriggers } from '../src/boardModules/workflowTriggers.js';
import { digest } from '../src/boardModules/webhookInput.js';
import { RunStore } from '../src/runStore.js';

const boardId = 'board-1766000000000-approval';
const workflow = { id: 'flow', revision: 1, data: {
  nodes: [
    { id: 'start', type: 'webhookTrigger', position: { x: 0, y: 0 }, data: { config: { method: 'GET' } } },
    { id: 'out', type: 'output', position: { x: 220, y: 0 }, data: { config: {} } },
  ],
  edges: [{ id: 'edge', source: 'start', target: 'out', sourceHandle: 'main' }],
} };

for (const change of ['revoked', 'db-error', 'replaced']) {
  test(`Webhook access after admission: ${change}`, async t => {
    const key = randomBytes(32).toString('base64url');
    let state = { id: 'initial', userId: 'member', workflowId: workflow.id, triggerId: 'start',
      type: 'webhookTrigger', enabled: true, path: 'demo', lease: 'first', method: 'GET',
      credentialId: 'key', credentials: [{ id: 'key', tokenHash: digest(key) }], events: [] };
    const db = {
      async execute(sql, args) {
        if (sql.includes('FROM user_accounts')) return [[{ id: 'member', display_name: 'Editor' }]];
        if (sql.includes('INSERT INTO board_modules')) state = JSON.parse(args[2]);
        else if (sql.includes('UPDATE board_modules')) state = {};
        else throw Error('Unexpected fixture query');
        return [{ affectedRows: 1 }];
      },
    };
    let admitted = false;
    const repository = {
      async transaction(work) {
        const result = await work(db);
        // Change access after the initial claim commits, before the first task.
        if (!admitted && result?.runId) {
          admitted = true;
          if (change === 'replaced') state = { ...state, id: 'new', lease: 'second', events: [] };
        }
        return result;
      },
      lockBoard: async () => ({ revision: 1 }),
      getModule: async () => ({ data: structuredClone(state) }),
      getWorkflow: async () => workflow,
    };
    const runStore = new RunStore();
    let restored = false;
    let checked = false;
    const acl = {
      async getBoardRole() {
        if (!admitted || restored) return 'editor';
        checked = true;
        if (change === 'db-error') throw Error('Temporary connection loss');
        return 'viewer';
      },
      authorizeBoard: async () => true,
    };
    const service = createWorkflowTriggers({ pool: db, repository, acl, runStore,
      json: (_res, status, body) => ({ status, code: body.code }) });
    t.after(() => service.stop());
    const deliver = () => service.handle({ method: 'GET', headers: { authorization: 'Bearer ' + key } },
      null, new URL('https://example.test/'), boardId, 'demo');

    assert.equal((await deliver()).status, 202);
    await settle(); // All I/O above is in memory, including the history write.
    assert.equal(runStore.boardSummaries(boardId)[0]?.status, 'cancelled');
    if (change !== 'replaced') assert.ok(checked);
    if (change === 'revoked') {
      restored = true;
      assert.deepEqual(await deliver(), { status: 404, code: 'WEBHOOK_DISABLED' });
      assert.equal(runStore.boardSummaries(boardId).length, 1);
    } else {
      assert.equal(state.enabled, true);
      assert.equal(state.lease, change === 'replaced' ? 'second' : 'first');
      if (change === 'replaced') assert.deepEqual(state.events, []);
    }
  });
}
