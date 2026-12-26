import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { changesAutomation } from '../src/boardModules/triggerState.js';
import { createWorkflowSchedules } from '../src/boardModules/workflowSchedules.js';
import { RunStore } from '../src/runStore.js';

const workflow = {
  nodes: [
    { id: 'start', type: 'scheduleTrigger', position: { x: 0, y: 0 }, data: { config: { frequency: 'minutes', interval: 5, timeZone: 'Asia/Taipei' } } },
    { id: 'end', type: 'output', position: { x: 200, y: 0 }, data: {} },
  ],
  edges: [{ id: 'edge-1', source: 'start', target: 'end', sourceHandle: 'main' }],
};

test('moving nodes or the viewport preserves activation, changing execution requires reactivation', () => {
  const moved = structuredClone(workflow);
  moved.nodes[0].position.x = 100;
  moved.viewport = { x: 20, y: 50, zoom: 2 };
  assert.equal(changesAutomation(workflow, moved), false);

  // The worker sorts outgoing branches by edge ID, even if endpoints are unchanged.
  const rewired = structuredClone(workflow);
  rewired.edges[0].id = 'edge-2';
  assert.equal(changesAutomation(workflow, rewired), true);
  const configured = structuredClone(workflow);
  configured.nodes[0].data.config.timeZone = 'Europe/Paris';
  assert.equal(changesAutomation(workflow, configured), true);
  const pinned = structuredClone(workflow);
  pinned.nodes[0].data.pinnedData = { version: 1, outputItemsByPort: { main: [{ json: { value: 1 } }] } };
  assert.equal(changesAutomation(workflow, pinned), true);
  assert.equal(changesAutomation(pinned, workflow), true);
});

test('schedule edits and removal revoke only previously automatic workflows', () => {
  const scheduled = structuredClone(workflow);
  const changed = structuredClone(scheduled);
  changed.nodes[0].data.config.interval = 10;
  assert.equal(changesAutomation(scheduled, changed), true);
  const manual = structuredClone(workflow);
  manual.nodes[0].type = 'manualTrigger';
  manual.nodes[0].data.config = {};
  assert.equal(changesAutomation(scheduled, manual), true);
  assert.equal(changesAutomation(manual, scheduled), false);
});

for (const [change, retainedId] of [['revoked', undefined], ['db-error', 'initial'], ['replaced', 'new']]) {
  test(`schedule authorization after claiming a slot: ${change}`, async t => {
    const boardId = 'board-6666666666666-abc';
    const now = Date.now();
    let state = { id: 'initial', userId: 'member', workflowId: 'flow', triggerId: 'start',
      type: 'scheduleTrigger', events: [], nextAt: now - 1000 };
    const pool = { execute: async () => [[{ boardId, nextAt: state.nextAt }]] };
    const db = {
      async execute(sql, args) {
        if (sql.includes('FROM user_accounts')) return [[{ id: 'member', display_name: 'Editor' }]];
        if (sql.includes('INSERT INTO board_modules')) state = JSON.parse(args[2]);
        else if (sql.includes('UPDATE board_modules')) state = {};
        else throw Error('Unexpected fixture query');
        return [{ affectedRows: 1 }];
      },
    };
    const repository = {
      transaction: work => work(db),
      lockBoard: async () => ({ revision: 1 }),
      getModule: async () => ({ data: structuredClone(state) }),
      getWorkflow: async () => ({ id: 'flow', revision: 1, data: workflow }),
    };
    const runStore = new RunStore();
    let claimed = false;
    let checkedAfterClaim = false;
    // Change the environment after the claim but before the first worker task.
    runStore.subscribe(() => {
      if (claimed) return;
      claimed = true;
      if (change === 'replaced') state = { ...state, id: 'new', events: [] };
    });
    const acl = {
      async getBoardRole() {
        if (!claimed) return 'editor';
        checkedAfterClaim = true;
        if (change === 'db-error') throw Error('Temporary connection loss');
        return 'viewer';
      },
      authorizeBoard: async () => true,
    };
    const schedules = createWorkflowSchedules({ pool, repository, acl, runStore, now: () => now });
    t.after(() => schedules.stop());
    await schedules.start();
    for (let i = 0; i < 100 && (!claimed || runStore.active.size); i++) await wait(10);
    assert.equal(runStore.boardSummaries(boardId)[0]?.status, 'cancelled');
    if (change !== 'replaced') assert.equal(checkedAfterClaim, true);
    assert.equal(state.id, retainedId);
    if (change === 'replaced') assert.deepEqual(state.events, []);
  });
}
