import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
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
  const mock = new URL('./fixtures/discordHttps.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--import', mock, executionServer], {
    cwd: scratch, stdio: 'ignore', windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, NODE_ENV: 'test',
      OVERDRIVE_DISCORD_DIR: join(scratch, 'discord'),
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

// Opt in with S25_TRIGGERS_MYSQL_TEST=1. All outbound HTTPS is intercepted.
test('workflow triggers with isolated MySQL, member sessions and execution server restarts', {
  skip: process.env.S25_TRIGGERS_MYSQL_TEST !== '1', timeout: 210_000,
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
      return { id: board.id, path, control: path + '/trigger', enable };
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
      await t.test('Discord uses the executing member for steps, manual and webhook runs with a mock HTTPS receiver', async () => {
        const settings = await create('Discord settings', workflow('manualTrigger', {}));
        const endpoint = settings.path + '/discord-connections';
        const url = 'https://discord.com/api/webhooks/' + '2'.repeat(18) + '/' + 'x'.repeat(48);
        const input = { action: 'create', expectedAccountId: owner.id, name: 'Test channel', url };
        await request(endpoint, { as: viewer }, 403);
        await request(endpoint, { as: guest }, 403);
        const { connection } = await request(endpoint, { as: owner, body: input }, 201);
        assert.deepEqual((await request(endpoint, { as: editor })).connections, []);
        assert.deepEqual(Object.keys(connection).sort(), ['id', 'name']);
        await restart();
        assert.deepEqual((await request(endpoint, { as: owner })).connections, [connection]);
        const graph = workflow('manualTrigger', {});
        graph.data.nodes.push({ id: 'message', type: 'discord', position: { x: 100, y: 0 },
          data: { label: 'Discord', config: { connectionId: connection.id, format: 'text', title: '',
            content: 'Test message', showRank: false, showTime: false } } });
        graph.data.edges[0].target = 'message';
        graph.data.edges.push({ id: 'receipt', source: 'message', sourceHandle: 'main', target: 'output' });
        const { path, enable } = await create('Manual Discord', graph);
        const step = { nodeId: 'message', expectedVersion: enable.expectedVersion, inputItems: [{ json: {} }] };
        const manual = { triggerId: 'trigger', expectedVersion: enable.expectedVersion };
        async function prompts(path, body) {
          const response = await sendRequest(path, { as: owner, body });
          assert.equal(response.status, 409);
          const prompt = await response.json();
          assert.equal(prompt.code, 'CONFIRM_WRITES');
          assert.equal(prompt.discord, true);
        }
        await prompts(path + '/steps', step);
        await prompts(path + '/runs', manual);
        const sendStep = as => request(path + '/steps', { as, body: { ...step, confirmWrites: true } });
        const receipt = { sent: 1, items: 1 };
        assert.deepEqual((await sendStep(owner)).outputItemsByPort.main[0].json, receipt);
        assert.equal((await sendStep(editor)).status, 'failed');
        const started = await request(path + '/runs', { as: owner, body: { ...manual, confirmWrites: true } }, 202);
        assert.deepEqual(await resultEvent(path, started.runId), receipt);
        graph.data.nodes[0].type = 'webhookTrigger';
        graph.data.nodes[0].data.config = { method: 'POST' };
        const auto = await create('Webhook Discord', graph);
        await prompts(auto.control, { ...auto.enable, confirmWrites: false });
        await request(auto.control, { as: editor, body: auto.enable }, 400);
        const active = await request(auto.control, { as: owner, body: auto.enable });
        const fired = await request(active.webhookPath, {
          body: { station: 'DaAn' }, headers: { authorization: 'Bearer ' + active.token },
        }, 202);
        assert.deepEqual(await resultEvent(auto.path, fired.runId), receipt);
        await request(auto.control, { as: owner, body: { enabled: false, activationId: active.activationId } });
        await request(endpoint, { as: owner, body: { action: 'delete', expectedAccountId: owner.id, id: connection.id } });
        assert.equal((await sendStep(owner)).status, 'failed');
      });
      await t.test('webhook checks ACL, protects its token, survives restart and stops on disable or edit', async () => {
        const graph = workflow('webhookTrigger', { method: 'POST' });
        const { id, path, control, enable } = await create('Webhook', graph);
        await request(control, { as: viewer, body: enable }, 403);
        await request(control, { as: guest, body: enable }, 403);
        await request(control, { as: owner, body: enable, headers: { origin: 'https://other.example.test' } }, 403);
        const active = await request(control, { as: editor, body: enable });
        assert.equal(active.enabled, true);
        assert.ok(active.webhookPath?.startsWith('/api/webhooks/') && active.token);
        const status = await request(control, { as: owner });
        assert.equal(status.enabled, true);
        assert.ok(!JSON.stringify(status).includes(active.token));
        const { modules } = await service.loadBoard(id, actor);
        assert.deepEqual(modules.map(module => module.type), ['workflow']);
        const [stored] = await db.execute('SELECT data_json FROM board_modules WHERE board_id=?', [id]);
        assert.equal(stored.length, 1);
        assert.ok(!JSON.stringify(stored).includes(active.token));
        const body = { station: 'Test', available_rent_bikes: 3 };
        const headers = { authorization: 'Bearer ' + active.token, 'x-event-id': randomUUID() };
        await request(active.webhookPath, { body }, 401);
        const disable = { enabled: false, activationId: active.activationId };
        await request(control, { as: viewer, body: disable }, 403);
        // Moving this node only changes the layout, so the existing URL must still work.
        graph.data.nodes[0].position.x = 42;
        const saved = await service.saveModule(id, graph, 1, actor);
        await restart();
        const fired = await request(active.webhookPath + '?district=DaAn&tag=a&tag=b', { body, headers }, 202);
        const event = await resultEvent(path, fired.runId);
        assert.deepEqual(event.body, body);
        assert.equal(event.method, 'POST');
        assert.equal(event.query.district, 'DaAn');
        assert.deepEqual(event.query.tag, ['a', 'b']);
        assert.equal(event.headers['x-event-id'], headers['x-event-id']);
        assert.ok(Number.isFinite(Date.parse(event.receivedAt)));
        assert.ok(!JSON.stringify(event).includes(active.token));
        for (let retry = 0; retry < 50; retry++) {
          const { events } = await request(control, { as: editor });
          assert.equal(events[0].runId, fired.runId);
          if (events[0].status === 'success') break;
          assert.ok(retry < 49, 'webhook history did not record the completed run');
          await wait(50);
        }
        await request(control, { as: owner, body: disable });
        await assertTriggerCleared(id);
        await request(active.webhookPath, { body, headers }, 404);
        await request(control, { as: owner, body: enable }, 409);
        const expectedVersion = { boardRevision: saved.boardRevision, workflowRevision: saved.moduleRevision };
        const next = await request(control, { as: owner, body: { ...enable, expectedVersion } });
        graph.data.nodes[0].data.config.method = 'GET';
        const edited = await service.saveModule(id, graph, saved.moduleRevision, actor);
        await assertTriggerCleared(id);
        assert.equal((await request(control, { as: owner })).enabled, false);
        await request(next.webhookPath, { body, headers: { authorization: 'Bearer ' + next.token } }, 404);
        const version = { boardRevision: edited.boardRevision, workflowRevision: edited.moduleRevision };
        const updated = await request(control, { as: owner, body: { ...enable, expectedVersion: version } });
        assert.ok(updated.activationId && updated.activationId !== next.activationId);
        const run = await request(updated.webhookPath, { headers: { authorization: 'Bearer ' + updated.token } }, 202);
        assert.equal((await resultEvent(path, run.runId)).method, 'GET');
      });

      await t.test('map request data in Set, reject bad requests and invalidate the URL after deleting the start node', async () => {
        const graph = workflow('webhookTrigger', { method: 'POST' });
        const fields = [
          { name: 'station', value: '{{$json.body.station}}', valueMode: 'expression' },
          { name: 'district', value: '{{$json.query.district}}', valueMode: 'expression' },
          { name: 'source', value: '{{$json.headers["x-event-id"]}}', valueMode: 'expression' },
        ];
        graph.data.nodes.push({ id: 'map', type: 'set', position: { x: 110, y: 0 },
          data: { label: 'Set', config: { fields, keepOtherFields: false } } });
        graph.data.edges[0].target = 'map';
        graph.data.edges.push({ id: 'mapped', source: 'map', sourceHandle: 'main', target: 'output' });
        const { id, path, control, enable } = await create('Map incoming fields', graph);
        const active = await request(control, { as: owner, body: enable });
        const headers = { authorization: 'Bearer ' + active.token, 'x-event-id': 'test-1' };
        const body = { station: '捷運大安站' };
        await request(active.webhookPath, { body, headers: { ...headers, authorization: 'Bearer ' + 'z'.repeat(43) } }, 401);
        await request(active.webhookPath, { body, headers: { ...headers, 'content-type': 'text/plain' } }, 415);
        await request(active.webhookPath, { body: null, headers }, 400);
        await request(active.webhookPath, { body: { large: 'x'.repeat(128_000) }, headers }, 413);
        assert.deepEqual((await request(control, { as: owner })).events, []);
        const accepted = await request(active.webhookPath + '?district=DaAn', { body, headers }, 202);
        assert.deepEqual(await resultEvent(path, accepted.runId), { ...body, district: 'DaAn', source: 'test-1' });
        graph.data.nodes = graph.data.nodes.filter(node => node.id !== 'trigger');
        graph.data.edges = graph.data.edges.filter(edge => edge.source !== 'trigger');
        await service.saveModule(id, graph, 1, actor);
        await assertTriggerCleared(id);
        await request(active.webhookPath, { body, headers }, 404);
        assert.equal((await request(control, { as: owner })).enabled, false);
      });

      await t.test('a valid webhook can be accepted even when a downstream node subsequently fails', async () => {
        const graph = workflow('webhookTrigger', { method: 'POST' });
        graph.data.nodes.push({ id: 'split', type: 'splitOut', position: { x: 110, y: 0 },
          data: { label: 'Split', config: { fieldPath: 'body.items' } } });
        graph.data.edges[0].target = 'split';
        graph.data.edges.push({ id: 'split-result', source: 'split', sourceHandle: 'main', target: 'output' });
        const { path, control, enable } = await create('Downstream failure', graph);
        const active = await request(control, { as: owner, body: enable });
        const { runId } = await request(active.webhookPath, {
          body: { items: 'not-an-array' }, headers: { authorization: 'Bearer ' + active.token },
        }, 202);
        for (let retry = 0; retry < 50; retry++) {
          const { events } = await request(control, { as: owner });
          if (events[0].status === 'failed') {
            assert.equal(events[0].runId, runId);
            const result = await request(path + '/runs/' + runId, { as: viewer });
            assert.equal(result.status, 'failed');
            assert.ok(result.nodeRuns.some(node => node.nodeId === 'split' && node.status === 'failed'));
            return;
          }
          await wait(50);
        }
        assert.fail('webhook history did not record the failed workflow');
      });

      await t.test('an HTTP write requires explicit consent before activation and does not run on activation', async () => {
        const graph = workflow('webhookTrigger', { method: 'POST' });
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

      await t.test('only one concurrent activation succeeds and a stale tab cannot disable the new GET webhook', async () => {
        const { path, control, enable } = await create('Concurrent', workflow('webhookTrigger', { method: 'GET' }));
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
        const headers = { authorization: 'Bearer ' + second.token };
        await request(first.webhookPath, { headers: { authorization: 'Bearer ' + first.token } }, 404);
        await request(second.webhookPath, { headers, body: {} }, 405);
        const fired = await request(second.webhookPath + '?station=101', { headers }, 202);
        const event = await resultEvent(path, fired.runId);
        assert.equal(event.method, 'GET');
        assert.equal(event.query.station, '101');
        assert.equal(event.body, null);
        const disable = { enabled: false, activationId: second.activationId };
        await request(control, { as: owner, body: disable });
        await request(control, { as: owner, body: { enabled: false } });
      });

      await t.test('revoking the activating editor or deleting the board blocks new deliveries', async () => {
        const { id, path, control, enable } = await create('Revocation', workflow('webhookTrigger', { method: 'POST' }));
        const send = active => request(active.webhookPath, {
          body: {}, headers: { authorization: 'Bearer ' + active.token },
        }, 404);
        const active = await request(control, { as: editor, body: enable });
        await db.execute("UPDATE team_members SET role='檢視者' WHERE team_id=? AND user_id=?", [teamId, editor.id]);
        await send(active);
        await assertTriggerCleared(id);
        assert.equal((await request(path + '/runs/live', { as: owner })).runs.length, 0);
        await request(control, { as: owner, body: { enabled: false } });
        const enabledByOwner = await request(control, { as: owner, body: enable });
        await service.deleteBoard(id, actor);
        await assertTriggerCleared(id);
        await send(enabledByOwner);
      });

    } finally {
      await server?.stop();
      await pool.end();
    }
  });
});
