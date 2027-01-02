import test from 'node:test';
import assert from 'node:assert/strict';
import { executeDemo, testDemoDiscord } from '../src/demoExecution.js';
import { runNodeStep } from '../../worker/src/engine.js';
import { remapBoardGraphIds } from '../../../packages/shared/src/boardGraphRemap.js';

const stationsUrl = 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json';
const url = 'https://public.example/data';
const node = (id, type, config = {}) => ({ id, type, data: { config } });
const http = (config = {}, id = 'http-1') => node(id, 'httpRequest', { method: 'GET', url, ...config });
const manual = node('trigger-1', 'manualTrigger');
const graphOf = (...nodes) => ({
  nodes, groups: [],
  edges: nodes.slice(1).map((current, i) => ({ id: 'e' + i, source: nodes[i].id, target: current.id,
    sourceHandle: 'main', targetHandle: 'input' })),
});
const run = (graph, body = {}, options = {}) => executeDemo({ triggerId: graph.nodes[0].id, graph, ...body },
  { request: unexpected, ...options });
const step = (node, body = {}, options = {}) => executeDemo({ node, inputItems: [{ json: {} }], ...body },
  { step: true, request: unexpected, ...options });
const unexpected = () => assert.fail('Unexpected network request');
const starter = graphOf(manual, http({ url: stationsUrl, urlMode: 'fixed', query: [], headers: [] }),
  node('filter-1', 'filter', { conditionVersion: 2, combine: 'and', typeValidation: 'strict', ignoreCase: false,
    conditions: [{ type: 'number', operator: 'gt', left: { kind: 'path', segments: ['available_rent_bikes'] },
      right: { kind: 'literal', value: 5 } }] }),
  node('sort-1', 'sort', { fields: [{ field: 'available_rent_bikes', direction: 'desc' }] }),
  node('limit-1', 'limit', { count: 10, position: 'first' }),
  node('output-1', 'output'));

test('the default demo returns a ranked top ten offline, including a single-step preview and summary-only events', async () => {
  const events = [];
  const result = await run(starter, { sample: true }, { onEvent: event => events.push(event) });
  assert.equal(result.status, 'success');
  assert.equal(result.sample, true);
  const rows = result.nodeRuns.at(-1).inputItems;
  assert.deepEqual(rows.map(item => item.json.available_rent_bikes), [23, 22, 19, 17, 16, 15, 14, 12, 9, 8]);
  assert.equal(events.at(-1).status, 'success');
  assert.ok(!JSON.stringify(events).includes('available_rent_bikes'));
  const preview = await step(starter.nodes[1], { sample: true });
  assert.equal(preview.sample, true);
  assert.equal(preview.outputItemsByPort.main.length, 15);
  await assert.rejects(step(http(), { sample: true }), { code: 'DEMO_INVALID' });
  await assert.rejects(step(http({ url: stationsUrl, query: { test: '1' } }), { sample: true }), { code: 'DEMO_INVALID' });
});

test('a large synthetic YouBike response fits the starter result, but custom nodes retain all fields', async () => {
  const rows = Array.from({ length: 1850 }, (_, i) => ({
    sno: String(i + 1), sna: 'YouBike2.0_測試站點編號' + i, sarea: '大安區', act: '1',
    available_rent_bikes: i % 30, available_return_bikes: 30 - i % 30, capacity: 30, ar: '台北市',
  }));
  const result = await run(starter, {}, { request: async target => {
    assert.equal(target.href, stationsUrl);
    return Response.json(rows);
  } });
  assert.equal(result.status, 'success');
  assert.equal(result.nodeRuns.at(-1).inputItems.length, 10);
  assert.equal(result.nodeRuns[1].outputItemsByPort.main[0].json.ar, undefined);
  const custom = await step(http({ url: stationsUrl }, 'user-node'), {}, { request: async () => Response.json([rows[0]]) });
  assert.deepEqual(custom.outputItemsByPort.main[0].json, rows[0]);
});

test('copied boards preserve live compaction and offline fallback without relying on node IDs', async () => {
  const copy = remapBoardGraphIds(starter);
  assert.notEqual(copy.nodes[1].id, 'http-1');
  const sample = await run(copy, { sample: true });
  assert.equal(sample.nodeRuns.at(-1).inputItems.length, 10);
  const single = await step(copy.nodes[1], { sample: true });
  assert.equal(single.outputItemsByPort.main.length, 15);
  const rows = [{ sna: 'A', available_rent_bikes: 9, ar: 'station address' }];
  const request = () => Response.json(rows);
  const live = await run(copy, {}, { request });
  assert.equal(live.nodeRuns.at(-1).inputItems[0].json.ar, undefined);
  copy.nodes[4].data.config.count = 12;
  const custom = await run(copy, {}, { request });
  assert.deepEqual(custom.nodeRuns.at(-1).inputItems[0].json, rows[0]);
  for (const change of [{ method: 'POST' }, { urlMode: 'expression' }, { query: [{ name: 'test', value: '1' }] },
    { headers: { 'X-Custom': 'test' } }, { url: stationsUrl + '?custom=1' }]) {
    const modified = structuredClone(copy);
    Object.assign(modified.nodes[1].data.config, change);
    await assert.rejects(run(modified, { sample: true }), { code: 'DEMO_INVALID' });
  }
  await assert.rejects(run(graphOf(manual, copy.nodes[1], http()), { sample: true }), { code: 'DEMO_INVALID' });
  await assert.rejects(run(graphOf(manual, copy.nodes[1], discord), { sample: true }), { code: 'DEMO_INVALID' });
});

test('demo-only public HTTPS reads leave the formal allow-list in place', async () => {
  const requestNode = http({ query: [{ name: 'page', value: '3' }], headers: { 'X-Region': 'tw' } });
  const result = await step(requestNode, {}, { request: async (target, init) => {
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    assert.equal(target.href, url + '?page=3');
    assert.equal(init.headers['X-Region'], 'tw');
    return Response.json({ count: 17 });
  } });
  assert.equal(result.status, 'success');
  assert.equal(result.outputItemsByPort.main[0].json.count, 17);
  const original = await runNodeStep(requestNode, [{ json: {} }], { fetchImpl: unexpected });
  assert.equal(original.status, 'failed');
  assert.match(original.error, /HTTP_ALLOWED_HOSTS/);
});

test('private destinations, nonstandard ports, credentials in URLs, writes and unsafe headers fail before I/O', async () => {
  for (const value of ['https://localhost', 'http://public.example', 'https://a.local', 'https://a.internal',
    'https://127.1/', 'https://[::1]/', 'https://u:p@public.example', 'https://public.example:444',
    url + '?access_token=example', url + '?k%65y=example', url + '#fragment',
    'https://discord.com/api/v10/webhooks/example/token']) {
    await assert.rejects(step(http({ url: value })), { code: 'DEMO_HTTP_URL' });
  }
  await assert.rejects(step(http({ method: 'POST' })), { code: 'DEMO_HTTP_METHOD' });
  for (const name of ['Cookie', 'User-Agent', 'X-HTTP-Method-Override', 'X-Forwarded-For', 'X-API-Key', 'X-Key', 'Authorization', 'Host'])
    await assert.rejects(step(http({ headers: [{ name, value: 'example' }] })), { code: 'DEMO_HTTP_HEADERS' });
  const resolved = await step(http({ url: '{{$json.address}}', urlMode: 'expression' }),
    { inputItems: [{ json: { address: 'http://public.example' } }] });
  assert.equal(resolved.errorCode, 'DEMO_HTTP_URL');
  const publicOnly = await step(http(), {}, { request: () => { throw Error('Blocked non-public HTTP destination'); } });
  assert.equal(publicOnly.errorCode, 'DEMO_HTTP_URL');
});

test('temporary credentials are tied to a single fixed origin, never included in events and blocked on echo', async () => {
  const key = { apiKey: 'Bearer fake-demo-value', header: 'Authorization', origin: new URL(url).origin };
  const body = { privateInputs: { 'http-1': key } };
  let calls = 0;
  const events = [];
  const result = await run(graphOf(manual, http(), http({}, 'http-2')), body, {
    onEvent: event => events.push(event),
    request: async (_, { headers }) => {
      assert.equal(headers.Authorization, calls++ === 0 ? key.apiKey : undefined);
      return Response.json({ ok: true }, { headers: { 'Set-Cookie': key.apiKey }, statusText: key.apiKey });
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.status, 'success');
  assert.ok(!JSON.stringify([result, events]).includes('fake-demo-value'));
  const echo = await step(http(), body, { request: async () => Response.json({ echo: key.apiKey }) });
  assert.equal(echo.errorCode, 'DEMO_HTTP_KEY');
  assert.ok(!JSON.stringify(echo).includes('fake-demo-value'));
  await assert.rejects(step(http({ url: 'https://different.example' }), body), { code: 'DEMO_HTTP_KEY' });
  await assert.rejects(step(http({ urlMode: 'expression' }), body), { code: 'DEMO_HTTP_KEY' });
});

test('HTTP errors do not follow redirects, expose upstream errors, consume unlimited data or flood destinations', async () => {
  const redirect = await step(http(), {}, { request: () => Response.redirect('https://different.example/secret') });
  assert.equal(redirect.errorCode, 'DEMO_HTTP_URL');
  assert.equal(redirect.httpResponses[0].statusCode, 302);
  assert.ok(!JSON.stringify(redirect).includes('different.example'));
  const html = await step(http(), {}, { request: () => new Response('<body>', { headers: { 'content-type': 'text/html' } }) });
  assert.equal(html.errorCode, 'DEMO_HTTP_RESPONSE');
  const huge = await step(http(), {}, { request: () => new Response('A'.repeat(2_097_153)) });
  assert.equal(huge.errorCode, 'DEMO_SIZE');
  const network = await step(http(), {}, { request: () => { throw Error('private upstream text'); } });
  assert.equal(network.errorCode, 'DEMO_HTTP_NETWORK');
  assert.ok(!JSON.stringify(network).includes('private upstream'));
  let count = 0;
  const batch = await step(http(), { inputItems: Array.from({ length: 6 }, () => ({ json: {} })) },
    { request: async () => Response.json({ index: ++count }) });
  assert.equal(count, 5);
  assert.equal(batch.errorCode, 'DEMO_LIMIT');
});

test('terminating an anonymous run aborts the broker and oversized execution histories never cross the thread boundary', async () => {
  const controller = new AbortController();
  let aborted = false;
  await assert.rejects(step(http(), {}, { signal: controller.signal, request: (_, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        aborted = true;
        reject(Error('Aborted'));
      }, { once: true });
      controller.abort();
    }) }), { code: 'DEMO_LIMIT' });
  assert.equal(aborted, true);
  const chain = graphOf(manual, http(), ...Array.from({ length: 4 }, (_, i) => node('limit-' + i, 'limit', { count: 1 })));
  await assert.rejects(run(chain, {}, { request: () => Response.json({ field: 'X'.repeat(1_200_000) }) }),
    { code: 'DEMO_SIZE', status: 413 });
});

const id = '123456789012345678';
const webhook = 'https://discord.com/api/webhooks/' + id + '/' + 'x'.repeat(50);
const discord = node('send', 'discord', { connectionId: '', content: 'Hello', combine: true, format: 'text', title: '' });
const approved = { privateInputs: { send: { url: webhook } }, confirmWrites: true };
test('Discord verification is read-only and an anonymous send requires one confirmed private destination', async () => {
  const verified = await testDemoDiscord(webhook, { request: async (target, init) => {
    assert.equal(target.href, webhook);
    assert.equal(init.method, 'GET');
    return Response.json({ id, type: 1, channel_id: 'demo', token: webhook });
  } });
  assert.deepEqual(verified, { ok: true });
  await assert.rejects(testDemoDiscord(webhook + '?thread_id=1', { request: unexpected }), { code: 'DEMO_DISCORD_URL' });
  await assert.rejects(step(discord, { privateInputs: approved.privateInputs }), { code: 'DEMO_CONFIRM' });
  await assert.rejects(step(discord, { confirmWrites: true }), { code: 'DEMO_DISCORD_URL' });
  for (const unsafe of [{ mentionMode: 'everyone' }, { combine: false }, { memberIds: ['abc'] }, { connectionId: 'saved' }])
    await assert.rejects(step(node('send', 'discord', unsafe), approved), { code: 'DEMO_DISCORD_LIMIT' });
  const joined = graphOf(manual, node('limit', 'limit', { count: 1 }), discord);
  joined.edges.push({ id: 'other-path', source: manual.id, target: discord.id });
  await assert.rejects(run(joined, approved), { code: 'DEMO_DISCORD_LIMIT' });
  const result = await run(graphOf(manual, discord), approved, { request: async (target, init) => {
    assert.equal(target.href, webhook + '?wait=true');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body).allowed_mentions, { parse: [] });
    return Response.json({ token: webhook });
  } });
  assert.equal(result.status, 'success');
  assert.equal(result.nodeRuns.at(-1).outputItemsByPort.main[0].json.sent, 1);
  assert.equal(result.snapshot.nodes[1].data.config.connectionId, '');
  assert.ok(!JSON.stringify(result).includes(webhook));
  const failed = await step(discord, approved, { request: async () => { throw Error(webhook); } });
  assert.equal(failed.errorCode, 'DEMO_DISCORD_URL');
  assert.ok(!JSON.stringify(failed).includes(webhook));
  const beforeSend = await run(graphOf(manual, discord), { targetNodeId: manual.id });
  assert.equal(beforeSend.status, 'success');
});

const demoHook = digit => 'https://discord.com/api/webhooks/' + digit.repeat(18) + '/' + 'z'.repeat(50);
const consent = digit => ({ confirmWrites: true, privateInputs: { send: { url: demoHook(digit) } } });
const textNode = node('send', 'discord', { format: 'text', combine: true, title: '', content: '{{$json.line}}',
  showRank: false, showTime: false });
const longRows = n => Array.from({ length: n }, (_, i) => ({ json: { line: String(i).repeat(1100) } }));

test('107 demo stations arrive exactly once in rank order, via a full card run and a text step', async () => {
  const inputItems = Array.from({ length: 107 }, (_, i) => ({ json: {
    站點: 'YouBike2.0_測試公園自行車站' + String(i + 1).padStart(3, '0'), 行政區: '大安區', 可借車輛: 10, 可還車位: 15,
  } }));
  const expected = inputItems.map(({ json }, i) =>
    (['🥇', '🥈', '🥉'][i] ?? (i + 1) + '.') + ' ' + json.站點 + '　可借 10 輛，空位 15 個');
  for (const [format, sizes] of [['embed', [95, 12]], ['text', [45, 45, 17]]]) {
    const posts = [];
    const options = { ip: 'demo-107', request: async (target, init) => {
      assert.equal(target.href, demoHook('2') + '?wait=true');
      assert.equal(init.method, 'POST');
      posts.push(JSON.parse(init.body));
      return Response.json({ id: 'ok' });
    } };
    const send = node('send', 'discord', { format, combine: true });
    const start = node('start', 'manualTrigger', { initialItems: inputItems.map(item => item.json) });
    const result = format === 'embed' ? await run(graphOf(start, send), consent('2'), options)
      : await step(send, { ...consent('2'), inputItems }, options);
    assert.equal(result.status, 'success', result.error);
    assert.ok(!JSON.stringify(result).includes(demoHook('2')));
    const output = result.nodeRuns?.at(-1) ?? result;
    assert.deepEqual(output.outputItemsByPort.main[0].json, { sent: sizes.length, items: 107 });
    const batches = posts.map(payload => {
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      if (format === 'embed') {
        assert.equal(payload.embeds[0].title, '大安區 YouBike 即時排行');
        assert.ok(payload.embeds[0].description.length <= 4096);
        return payload.embeds[0].description.split('\n');
      }
      assert.ok(payload.content.length <= 2000);
      const lines = payload.content.split('\n');
      assert.equal(lines.shift(), '大安區 YouBike 即時排行');
      assert.match(lines.pop(), /^<t:\d+:t>$/);
      return lines;
    });
    assert.deepEqual(batches.map(rows => rows.length), sizes);
    assert.deepEqual(batches.flat(), expected);
  }
});

test('demo rejects a bad final row or more than five messages before the first POST', async () => {
  let calls = 0;
  const send = inputItems => step(textNode, { ...consent('3'), inputItems },
    { ip: 'demo-content', request: async () => { calls++; return Response.json({}); } });
  assert.equal((await send(longRows(6))).error, 'DISCORD_ITEM_LIMIT');
  assert.equal((await send([...longRows(2), { json: { line: 'x'.repeat(2001) } }])).error, 'DISCORD_MESSAGE_TOO_LONG');
  assert.equal((await send([...longRows(2), { json: { line: '<@123>' } }])).errorCode, 'DEMO_DISCORD_LIMIT');
  assert.equal(calls, 0);
  assert.equal((await send(longRows(5))).status, 'success');
  assert.equal(calls, 5);
});

test('demo reserves an entire batch against both minute limits, including concurrent checks', async () => {
  const ip = 'demo-quota';
  const hook = demoHook('4');
  await testDemoDiscord(hook, { ip, request: async () => Response.json({ type: 1, id: '4'.repeat(18), channel_id: '1' }) });
  let posts = 0;
  const send = (count, digit, source) => step(textNode, { ...consent(digit), inputItems: longRows(count) },
    { ip: source, request: async () => { posts++; return Response.json({}); } });
  assert.equal((await send(5, '4', 'another-source')).errorCode, 'DEMO_DISCORD_QUOTA');
  assert.equal((await send(5, '5', ip)).errorCode, 'DEMO_DISCORD_QUOTA');
  assert.equal(posts, 0);
  let competing;
  const first = await step(textNode, { ...consent('4'), inputItems: longRows(3) }, { ip, request: async () => {
    // Start another run while the very first POST is still awaiting a response.
    if (++posts === 1) competing = await send(3, '4', ip);
    return Response.json({});
  } });
  assert.equal(first.status, 'success');
  assert.equal(competing.errorCode, 'DEMO_DISCORD_QUOTA');
  assert.equal(posts, 3);
  assert.equal((await send(1, '4', ip)).status, 'success');
  assert.equal(posts, 4);
});

test('failed demo delivery stops the batch, preserves the partial-send warning and releases unused quota', async () => {
  let posts = 0;
  const send = count => step(textNode, { ...consent('6'), inputItems: longRows(count) },
    { ip: 'demo-partial', request: async () => {
      if (++posts === 2) throw Error(demoHook('6'));
      return Response.json({});
    } });
  const failed = await send(5);
  assert.equal(failed.errorCode, 'DEMO_DISCORD_PARTIAL');
  assert.equal(posts, 2);
  assert.ok(!JSON.stringify(failed).includes(demoHook('6')));
  assert.equal((await send(3)).status, 'success');
  assert.equal(posts, 5);
});

test('the demo stops immediately on a Discord 429 or cancellation without retrying', async () => {
  const body = { ...consent('7'), inputItems: longRows(3) };
  let posts = 0;
  const throttled = await step(textNode, body, { ip: 'demo-abort', request: async () => {
    posts++;
    return new Response(null, { status: 429 });
  } });
  assert.equal(throttled.errorCode, 'DEMO_DISCORD_RATE_LIMIT');
  assert.equal(posts, 1);
  const controller = new AbortController();
  await assert.rejects(step(textNode, body, { ip: 'demo-abort', signal: controller.signal, request: async () => {
    posts++;
    controller.abort();
    return Response.json({});
  } }), { code: 'DEMO_LIMIT' });
  assert.equal(posts, 2);
});

test('manual Webhook previews use body/query while automatic events reject all external nodes and schedules', async () => {
  const hook = node('hook', 'webhookTrigger', { method: 'POST' });
  const triggerData = { method: 'POST', body: { count: 1 }, query: {}, headers: {} };
  const preview = await run(graphOf(hook), { triggerData: { count: 2 } });
  assert.deepEqual(preview.nodeRuns[0].outputItemsByPort.main[0].json.body, { count: 2 });
  const query = await step(node('hook', 'webhookTrigger', { method: 'GET' }), { triggerData: { count: 3 } });
  assert.deepEqual(query.outputItemsByPort.main[0].json.query, { count: 3 });
  const real = await run(graphOf(hook), { triggerData: { count: 2 } }, { triggerData });
  assert.deepEqual(real.nodeRuns[0].outputItemsByPort.main[0].json, triggerData);
  for (const output of [http(), discord])
    await assert.rejects(run(graphOf(hook, output), {}, { triggerData }), { code: 'DEMO_WEBHOOK' });
  await assert.rejects(step(node('schedule', 'scheduleTrigger')), { code: 'DEMO_NODE' });
});
