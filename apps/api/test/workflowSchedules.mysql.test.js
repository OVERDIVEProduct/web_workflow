import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { accountSessionCookie, createAccountSession } from '../src/accountSessions.js';
import { createBoardPersistenceService } from '../src/boardModules/index.js';
import { createMemberBoardAclAdapter } from '../src/boardModules/memberAccessPolicy.js';
import { registerAccount } from '../src/registerAccount.js';
import { schemaChecksum, schemaContract, schemaVersion } from '../src/schemaContract.js';

const origin = 'http://127.0.0.1:5173';
const executionServer = fileURLToPath(new URL('../src/executionServer.js', import.meta.url));

async function launch({ options, scratch }) {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  // Do not inherit developer credentials, proxies, local execution flags or logs.
  const child = spawn(process.execPath, [executionServer], {
    cwd: scratch, stdio: 'ignore', windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, NODE_ENV: 'test',
      EXECUTION_BIND_HOST: '127.0.0.1', API_PORT: String(port), EXECUTION_ALLOWED_ORIGINS: origin,
      OVERDRIVE_DIAGNOSTICS: '0', MYSQL_HOST: options.host, MYSQL_PORT: String(options.port),
      MYSQL_DATABASE: options.database, MYSQL_USER: options.user, MYSQL_PASSWORD: options.password,
    },
  });
  const exit = once(child, 'exit');
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
  try {
    for (let i = 0; i < 200; i++) {
      assert.equal(child.exitCode, null, 'execution server exited during startup');
      const health = await fetch(base + '/health', { signal: AbortSignal.timeout(1000) })
        .then(response => response.json()).catch(() => null);
      if (health?.database === 'up' && health.schemaVersion === schemaVersion) return { base, stop };
      await wait(50);
    }
    assert.fail('execution server did not connect to the isolated MySQL instance');
  } catch (error) {
    await stop();
    throw error;
  }
}

async function createTeam(db) {
  const members = [];
  for (const role of ['擁有者', '編輯者', '檢視者', '外部編輯者']) {
    const email = randomUUID() + '@example.test';
    const account = await registerAccount(db, { email, displayName: role, password: randomUUID().slice(0, 22) + 'Aa1' });
    assert.equal(account.status, 201);
    const id = account.body.id;
    const { token } = await createAccountSession(db, id);
    members.push({ id, email, role, cookie: accountSessionCookie + '=' + token });
  }
  const [owner, editor, viewer, guest] = members;
  const teamId = randomUUID(), projectId = randomUUID();
  await db.execute('INSERT INTO teams (id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',
    [teamId, 'Trigger tests', owner.email, owner.id]);
  for (const member of [owner, editor, viewer]) {
    await db.execute('INSERT INTO team_members (team_id,email,role,user_id) VALUES (?,?,?,?)',
      [teamId, member.email, member.role, member.id]);
  }
  await db.execute("INSERT INTO projects (id,team_id,name,owner_user_id,visibility) VALUES (?,?,?,?,'Public')",
    [projectId, teamId, 'Automation', owner.id]);
  await db.execute("INSERT INTO project_members (project_id,user_id,role,source) VALUES (?,?,'編輯者','external')",
    [projectId, guest.id]);
  return { owner, editor, viewer, guest, teamId, projectId };
}

function workflow(type, config) {
  return {
    type: 'workflow', schemaVersion: 1,
    data: {
      nodes: [
        { id: 'trigger', type, position: { x: 0, y: 0 }, data: { label: 'Start', config } },
        { id: 'output', type: 'output', position: { x: 220, y: 0 }, data: { label: 'End', config: {} } },
      ],
      edges: [{ id: 'edge', source: 'trigger', sourceHandle: 'main', target: 'output' }],
    },
  };
}

// Opt in with SCHEDULE_MYSQL_TEST=1. The last test waits for a real one-minute slot.
test('schedule trigger with isolated MySQL, member sessions and execution server restarts', {
  skip: process.env.SCHEDULE_MYSQL_TEST !== '1', timeout: 210_000,
}, async t => {
  await withTemporaryMysql(tools84(), async fixture => {
    const { db, options } = fixture;
    assert.equal(options.host, '127.0.0.1');
    assert.ok(options.port > 1024 && options.port !== 3306);
    for (const table of schemaContract.tables) await db.query(table.ddl);
    await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',
      [schemaVersion, schemaChecksum]);
    const { owner, editor, viewer, guest, teamId, projectId } = await createTeam(db);
    const pool = mysql.createPool(options);
    const service = createBoardPersistenceService(pool);
    const acl = createMemberBoardAclAdapter(pool);
    const member = { userId: owner.id, email: owner.email };
    const actor = {
      ...member,
      authorizeProjectCreate: (cn, projectId, action) => acl.authorizeProjectCreate(cn, { ...member, projectId, action }),
      authorizeBoard: (cn, boardId, action) => acl.authorizeBoard(cn, { ...member, boardId, action }),
    };
    let server;
    async function restart() {
      await server?.stop();
      server = await launch(fixture);
    }
    const sendRequest = (path, { as, body, headers, base = server.base }) => fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(as && { origin, cookie: as.cookie }), ...headers },
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    async function request(path, options, expected = 200) {
      const result = await sendRequest(path, options);
      assert.equal(result.status, expected);
      if (result.ok) return result.json();
      await result.body?.cancel();
    }
    async function resultEvent(path, id, base) {
      for (let i = 0; i < 100; i++) {
        const run = await request(path + '/runs/' + id, { as: viewer, base });
        if (['running', 'queued'].includes(run.status)) { await wait(50); continue; }
        assert.equal(run.status, 'success');
        assert.ok(!Object.hasOwn(run, 'snapshot'));
        return run.nodeRuns.find(step => step.nodeId === 'output').inputItems[0].json;
      }
      assert.fail('trigger run did not finish');
    }
    async function create(name, graph) {
      const board = await service.createBoard({ projectId, name, workflow: graph }, actor);
      const expectedVersion = { boardRevision: board.revision, workflowRevision: 1 };
      const enable = { enabled: true, triggerId: 'trigger', expectedVersion, confirmWrites: true };
      const path = '/api/boards/' + board.id;
      return { id: board.id, path, control: path + '/schedule', enable };
    }
    async function assertTriggerCleared(boardId) {
      const [rows] = await db.execute(
        "SELECT board_id FROM board_modules WHERE board_id=? AND module_type='workflow-trigger' AND JSON_LENGTH(data_json)>0",
        [boardId],
      );
      assert.equal(rows.length, 0);
    }
    try {
      await restart();
      const schedule = () => workflow('scheduleTrigger', { frequency: 'minutes', interval: 15, timeZone: 'Asia/Taipei' });
      // Change only the persisted due instant in this private fixture, then restart.
      async function overdue(id, at = Date.now() - 1000) {
        await db.execute(`UPDATE board_modules SET data_json=JSON_SET(data_json,'$.nextAt',?)
          WHERE board_id=? AND module_type='workflow-trigger'`, [at, id]);
        await restart();
      }
      async function waitForState(control, matches) {
        for (let retry = 0; retry < 100; retry++) {
          const state = await request(control, { as: owner });
          if (matches(state)) return state;
          await wait(100);
        }
        assert.fail('schedule did not reach the expected state');
      }

      await t.test('only authorized members can manage a committed schedule, not a client-supplied graph', async () => {
        const graph = schedule();
        const { id, control, enable } = await create('Consent', graph);
        await request(control, {}, 401);
        await request(control, { as: viewer }, 403);
        await request(control, { as: owner, body: { ...enable, graph } }, 400);
        await request(control, { as: owner, body: { ...enable, triggerId: 'output' } }, 400);
        await request(control, { as: owner, body: { ...enable, expectedVersion: null } }, 400);
        await request(control, { as: owner, body: enable, headers: { origin: '' } }, 403);
        await request(control, { as: viewer, body: enable }, 403);
        await request(control, { as: guest, body: enable }, 403);
        await request(control, { as: owner, body: enable, headers: { origin: 'https://other.example.test' } }, 403);
        const active = await request(control, { as: editor, body: enable });
        assert.equal(active.enabled, true);
        const status = await request(control, { as: owner });
        assert.equal(status.enabled, true);
        assert.equal(status.userId, undefined);
        const { modules } = await service.loadBoard(id, actor);
        assert.deepEqual(modules.map(module => module.type), ['workflow']);
        const disable = { enabled: false, activationId: active.activationId };
        await request(control, { as: viewer, body: disable }, 403);
        // A layout-only edit must not revoke consent.
        graph.data.nodes[0].position.x = 42;
        const saved = await service.saveModule(id, graph, 1, actor);
        await restart();
        assert.equal((await request(control, { as: owner })).nextRunAt, active.nextRunAt);
        await request(control, { as: owner, body: disable });
        await assertTriggerCleared(id);
        await request(control, { as: owner, body: enable }, 409);
        const expectedVersion = { boardRevision: saved.boardRevision, workflowRevision: saved.moduleRevision };
        const next = await request(control, { as: owner, body: { ...enable, expectedVersion } });
        graph.data.nodes[0].data.config.interval = 30;
        const edited = await service.saveModule(id, graph, saved.moduleRevision, actor);
        await assertTriggerCleared(id);
        assert.equal((await request(control, { as: owner })).enabled, false);
        const version = { boardRevision: edited.boardRevision, workflowRevision: edited.moduleRevision };
        const updated = await request(control, { as: owner, body: { ...enable, expectedVersion: version } });
        assert.ok(updated.activationId && updated.activationId !== next.activationId);
        await request(control, { as: owner, body: { enabled: false, activationId: updated.activationId } });
      });

      await t.test('an HTTP write requires explicit consent before activation and does not run on activation', async () => {
        const graph = schedule();
        const config = { method: 'POST', url: 'https://example.invalid/never-called' };
        graph.data.nodes.push({ id: 'send', type: 'httpRequest', position: { x: 110, y: 0 }, data: { label: 'Send', config } });
        graph.data.edges[0].target = 'send';
        graph.data.edges.push({ id: 'result', source: 'send', sourceHandle: 'main', target: 'output' });
        const { path, control, enable } = await create('Write consent', graph);
        const response = await sendRequest(control, { as: owner, body: { ...enable, confirmWrites: false } });
        assert.equal(response.status, 409);
        assert.equal((await response.json()).code, 'CONFIRM_WRITES');
        assert.equal((await request(control, { as: owner })).enabled, false);
        const active = await request(control, { as: owner, body: enable });
        assert.equal(active.enabled, true);
        assert.equal((await request(path + '/runs/live', { as: owner })).runs.length, 0);
        await request(control, { as: owner, body: { enabled: false, activationId: active.activationId } });
      });

      await t.test('only one concurrent activation succeeds and a stale tab cannot disable the new schedule', async () => {
        const { control, enable } = await create('Concurrent', schedule());
        const responses = await Promise.all([owner, editor].map(as => sendRequest(control, { as, body: enable })));
        assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
        await responses.find(response => response.status === 409).body?.cancel();
        const first = await responses.find(response => response.ok).json();
        const stale = { enabled: false, activationId: first.activationId };
        await request(control, { as: owner, body: stale });
        const second = await request(control, { as: editor, body: enable });
        assert.ok(second.activationId && second.activationId !== first.activationId);
        await request(control, { as: owner, body: { enabled: false } }, 409);
        await request(control, { as: owner, body: stale }, 409);
        const disable = { enabled: false, activationId: second.activationId };
        await request(control, { as: owner, body: disable });
        await request(control, { as: owner, body: { enabled: false } });
      });

      await t.test('after a long outage only one missed slot runs and the original cadence resumes', async () => {
        const { id, path, control, enable } = await create('Catch up', schedule());
        const active = await request(control, { as: owner, body: enable });
        const step = 15 * 60_000;
        const past = Date.now() - 3 * step - 10_000;
        await overdue(id, past);
        const restored = await waitForState(control, state => state.events[0]?.status === 'success');
        assert.equal(restored.events.length, 1);
        assert.equal(Date.parse(restored.nextRunAt), past + 4 * step);
        const event = await resultEvent(path, restored.events[0].runId);
        assert.equal(Date.parse(event.scheduledAt), past);
        await request(control, { as: owner, body: { enabled: false, activationId: active.activationId } });
      });

      await t.test('a failed downstream step is visible in schedule history and the full run', async () => {
        const graph = schedule();
        graph.data.nodes.push({ id: 'split', type: 'splitOut', position: { x: 110, y: 0 },
          data: { label: 'Split', config: { fieldPath: 'body.items' } } });
        graph.data.edges[0].target = 'split';
        graph.data.edges.push({ id: 'split-result', source: 'split', sourceHandle: 'main', target: 'output' });
        const { id, path, control, enable } = await create('Downstream failure', graph);
        const active = await request(control, { as: owner, body: enable });
        await overdue(id);
        const state = await waitForState(control, item => item.events[0]?.status === 'failed');
        const run = await request(path + '/runs/' + state.events[0].runId, { as: viewer });
        assert.equal(run.status, 'failed');
        assert.ok(run.nodeRuns.some(step => step.nodeId === 'split' && step.status === 'failed'));
        await request(control, { as: owner, body: { enabled: false, activationId: active.activationId } });
      });

      await t.test('revoking the activating editor or deleting the board prevents future executions', async () => {
        const { id, path, control, enable } = await create('Revocation', schedule());
        await request(control, { as: editor, body: enable });
        await db.execute("UPDATE team_members SET role='檢視者' WHERE team_id=? AND user_id=?", [teamId, editor.id]);
        await overdue(id);
        await waitForState(control, state => !state.enabled);
        await assertTriggerCleared(id);
        assert.equal((await request(path + '/runs/live', { as: owner })).runs.length, 0);
        await request(control, { as: owner, body: { enabled: false } });
        await request(control, { as: owner, body: enable });
        await service.deleteBoard(id, actor);
        await assertTriggerCleared(id);
      });

      await t.test('two execution services restore the same one-minute schedule and claim its slot once', async t => {
        const config = { frequency: 'minutes', interval: 1, timeZone: 'Asia/Taipei' };
        const { path, control, enable } = await create('Schedule', workflow('scheduleTrigger', config));
        const active = await request(control, { as: owner, body: enable });
        assert.equal(active.enabled, true);
        assert.ok(Number.isFinite(Date.parse(active.nextRunAt)));
        await restart();
        const peer = await launch(fixture);
        t.after(() => peer.stop());
        const restored = await request(control, { as: owner });
        assert.equal(restored.enabled, true);
        assert.equal(restored.timeZone, config.timeZone);
        assert.equal(restored.nextRunAt, active.nextRunAt);
        const due = Date.parse(restored.nextRunAt);
        assert.ok(due <= Date.now() + 61_000 && due > Date.now() - 1000);
        await wait(Math.max(0, due - Date.now()), undefined, { signal: t.signal });
        for (let i = 0; i < 60; i++) {
          const record = await request(control, { as: owner });
          if (record.events[0]?.status !== 'success') { await wait(250); continue; }
          assert.equal(record.events.length, 1);
          assert.equal(Date.parse(record.nextRunAt), due + 60_000);
          const results = await Promise.all([server.base, peer.base].map(async base => {
            const { runs } = await request(path + '/runs/live', { as: viewer, base });
            return runs.map(run => ({ base, id: run.id }));
          }));
          const all = results.flat();
          assert.equal(all.length, 1);
          assert.equal(all[0].id, record.events[0].runId);
          const event = await resultEvent(path, all[0].id, all[0].base);
          assert.equal(event.timeZone, config.timeZone);
          assert.equal(Date.parse(event.scheduledAt), due);
          const disable = { enabled: false, activationId: restored.activationId };
          await request(control, { as: owner, body: disable });
          assert.equal((await request(control, { as: owner })).enabled, false);
          return;
        }
        assert.fail('the scheduled workflow did not run');
      });
    } finally {
      await server?.stop();
      await pool.end();
    }
  });
});
