import test from 'node:test';
import assert from 'node:assert/strict';
import { runNodeStep, runWorkflow } from '../src/engine.js';
import { buildDiscordMessages, defaultDiscordConfig, validateDiscordConfig } from '../../../packages/shared/src/discordMessage.js';
import { createPinnedData } from '../../../packages/shared/src/pinnedData.js';

const connectionId = '0234aef2-5357-4952-a112-958e42b84d28';
const now = new Date('2026-01-01T01:00:00Z');
const items = [
  { json: { 站點: '捷運科技大樓站', 可借車輛: 24, 可還車位: 0 } },
  { json: { 站點: '師大公園', 可借車輛: 7, 可還車位: 13 } },
];
const discord = (config = {}, id = 'notify') => ({ id, type: 'discord', data: { config: { connectionId, ...config } } });
const trigger = (input = items) => ({
  id: 'trigger-1', type: 'manualTrigger', data: { config: { initialItems: input.map(item => item.json) } },
});
const edge = (source, target) => ({ id: source + '-' + target, source, target, sourceHandle: 'main' });

test('Webhook body, repeated query and application header map via Set to Discord and Output', async () => {
  const fields = [
    { name: 'station', value: '{{$json.body.station}}' },
    { name: 'district', value: '{{$json.query.district[1]}}' },
    { name: 'requestId', value: '{{$json.headers["x-event-id"]}}' },
  ].map(field => ({ ...field, valueMode: 'expression' }));
  const graph = {
    id: 'webhook-notification',
    nodes: [
      { id: 'hook', type: 'webhookTrigger', data: { config: { method: 'POST' } } },
      { id: 'set', type: 'set', data: { config: { fields, keepOtherFields: false } } },
      discord({ format: 'text', title: '', content: '{{$json.requestId}} {{$json.district}} {{$json.station}}',
        showRank: false, showTime: false }),
      { id: 'output', type: 'output' },
    ],
    edges: [edge('hook', 'set'), edge('set', 'notify'), edge('set', 'output')],
  };
  const messages = [];
  const run = await runWorkflow(graph, {
    triggerId: 'hook',
    triggerData: { method: 'POST', body: { station: '師大公園' },
      query: { district: ['中山區', '大安區'] }, headers: { 'x-event-id': 'ab-12' } },
    sendDiscord: async (_id, payload) => messages.push(payload.content),
  });
  assert.equal(run.status, 'success', run.error);
  assert.deepEqual(messages, ['ab-12 大安區 師大公園']);
  assert.deepEqual(run.nodeRuns.find(node => node.nodeId === 'output').inputItems[0].json,
    { requestId: 'ab-12', district: '大安區', station: '師大公園' });
});

test('a scheduled event reaches Discord and Output without carrying over preview data', async () => {
  const triggerData = { scheduledAt: '2026-06-07T06:00:00.000Z', timeZone: 'Asia/Taipei' };
  const graph = {
    id: 'schedule-notification',
    nodes: [
      { id: 'clock', type: 'scheduleTrigger', data: {
        config: { frequency: 'hours', interval: 1, timeZone: triggerData.timeZone },
      } },
      discord({ format: 'text', title: '', content: '{{$json.scheduledAt}} {{$json.timeZone}}',
        showRank: false, showTime: false }),
      { id: 'output', type: 'output' },
    ],
    edges: [edge('clock', 'notify'), edge('clock', 'output')],
  };
  const messages = [];
  const run = await runWorkflow(graph, {
    triggerId: 'clock', triggerData, usePinnedData: true,
    sendDiscord: async (_id, payload) => messages.push(payload.content),
  });
  assert.equal(run.status, 'success', run.error);
  assert.equal(run.usePinnedData, false);
  assert.deepEqual(messages, [triggerData.scheduledAt + ' ' + triggerData.timeZone]);
  assert.deepEqual(run.nodeRuns.find(node => node.nodeId === 'output').inputItems[0].json, triggerData);
});

test('YouBike HTTP data can send the top five without changing its Output branch', async () => {
  const stations = [11, 15, 3, 24, 7, 19].map((available, i) => ({
    sna: '測試站 ' + i, available_rent_bikes: available, available_return_bikes: 30 - available,
  }));
  const fields = [
    { name: '站點', value: '{{$json.sna}}' },
    { name: '可借車輛', value: '{{$json.available_rent_bikes}}' },
    { name: '可還車位', value: '{{$json.available_return_bikes}}' },
  ].map(field => ({ ...field, valueMode: 'expression' }));
  const step = (type, config) => ({ id: type, type, data: { config } });
  const graph = {
    id: 'discord-rankings',
    nodes: [
      trigger([{ json: {} }]),
      step('httpRequest', { method: 'GET', url: 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json' }),
      step('sort', { fields: [{ field: 'available_rent_bikes', direction: 'desc' }] }),
      step('limit', { count: 5, position: 'first' }),
      step('set', { fields, keepOtherFields: false }),
      step('output', {}), discord(),
    ],
    edges: [edge('trigger-1', 'httpRequest'), edge('httpRequest', 'sort'), edge('sort', 'limit'),
      edge('limit', 'set'), edge('set', 'output'), edge('set', 'notify')],
  };
  const messages = [];
  const run = await runWorkflow(graph, {
    fetchImpl: async () => Response.json(stations),
    sendDiscord: async (_id, payload) => messages.push(payload),
  });
  assert.equal(run.status, 'success', run.error);
  assert.equal(messages.length, 1);
  const output = run.nodeRuns.find(node => node.nodeId === 'output').inputItems;
  assert.deepEqual(output.map(item => item.json.可借車輛), [24, 19, 15, 11, 7]);
  const lines = messages[0].embeds[0].description.split('\n');
  assert.equal(lines.length, 5);
  assert.ok(lines.every((line, i) => line.includes(output[i].json.站點)));
});

test('YouBike preview and delivery use the same ranked embed without a credential or mentions', async () => {
  const config = { ...defaultDiscordConfig, imageUrl: 'https://example.com/bikes.png' };
  const [preview] = buildDiscordMessages(config, items, { now });
  assert.deepEqual(preview, {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: '大安區 YouBike 即時排行', color: 0xEDE186, timestamp: now.toISOString(),
      image: { url: config.imageUrl },
      description: '🥇 捷運科技大樓站　可借 24 輛，空位 0 個\n🥈 師大公園　可借 7 輛，空位 13 個',
    }],
  });
  const calls = [];
  const node = discord({ ...config, connectionId });
  const step = await runNodeStep(node, items, { sendDiscord: async (...args) => calls.push(args) });
  assert.equal(step.status, 'success', step.error);
  assert.equal(calls.length, 1);
  const [id, payload, signal] = calls[0];
  assert.equal(id, connectionId);
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(payload, buildDiscordMessages(config, items, { now: new Date(payload.embeds[0].timestamp) })[0]);
  assert.deepEqual(step.outputItemsByPort.main, [{ json: { sent: 1, items: 2 } }]);
});

test('plain per-item delivery supports quoted paths, nested arrays, false values and no mention parsing', () => {
  const config = { format: 'text', title: '{{$json["地點.名稱"]}}', content: '{{ $json.清單[0].active }} @everyone',
    showRank: false, showTime: false, combine: false };
  const rows = ['甲', '乙'].map(name => ({ json: { '地點.名稱': name, 清單: [{ active: false }] } }));
  assert.deepEqual(buildDiscordMessages(config, rows), ['甲', '乙'].map(name => ({
    content: name + '\nfalse @everyone', allowed_mentions: { parse: [] },
  })));
  assert.ok(buildDiscordMessages({ ...config, showTime: true }, rows, { now })[0].content.endsWith('<t:1767229200:t>'));
  const braces = buildDiscordMessages({ ...config, title: '', content: '{{$json["a{{b}}"]}}' }, [{ json: { 'a{{b}}': '測試' } }]);
  assert.equal(braces[0].content, '測試');
});

test('recipient references come only from fixed node settings and never enter the payload or result', async () => {
  const selected = ['11111111-2222-4333-8444-555555555555', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'];
  const calls = [];
  const input = [{ json: { name: '@here <@111111111111111111>', memberIds: ['ignored'] } }];
  const config = { memberIds: selected, showTime: false, showRank: false, title: '', content: '{{$json.name}}' };
  const step = await runNodeStep(discord(config), input, { sendDiscord: async (...args) => calls.push(args) });
  assert.equal(step.status, 'success', step.error);
  assert.deepEqual(calls[0][3], selected);
  assert.deepEqual(calls[0][1].allowed_mentions, { parse: [] });
  assert.deepEqual(step.outputItemsByPort.main, [{ json: { sent: 1, items: 1 } }]);
  for (const key of selected) {
    assert.ok(!JSON.stringify(calls[0][1]).includes(key));
    assert.ok(!JSON.stringify(step.outputItemsByPort).includes(key));
  }
  for (const memberIds of [null, {}, '{{$json.memberIds}}', ['1'.repeat(18)], ['{{$json.id}}'], [...selected, selected[0]]]) {
    assert.equal(validateDiscordConfig({ memberIds }), 'DISCORD_INVALID_CONFIG');
  }
  const many = Array.from({ length: 21 }, (_, i) => selected[0].slice(0, -2) + String(i).padStart(2, '0'));
  assert.equal(validateDiscordConfig({ memberIds: many }), 'DISCORD_INVALID_CONFIG');
  assert.equal(validateDiscordConfig({ memberIds: many.slice(1) }), null);
  const invalid = await runNodeStep(discord(config), input, {
    sendDiscord: async () => { throw Error('DISCORD_MEMBER_NOT_FOUND'); },
  });
  assert.equal(invalid.error, 'DISCORD_MEMBER_NOT_FOUND');
});

test('combined messages use every available character without splitting an item or resetting its heading', () => {
  const config = { title: '{{$json.站點}}', content: '{{$json.line}}', showRank: false, showTime: true };
  for (const format of ['text', 'embed']) {
    const time = '<t:1767229200:t>';
    const size = format === 'text' ? 2000 - ('甲\n\n' + time).length : 4096;
    const lines = ['x'.repeat(size - 3), '🚲', '多行\n內容'];
    const rows = lines.map((line, i) => ({ json: { 站點: i ? '乙' : '甲', line } }));
    const messages = buildDiscordMessages({ ...config, format }, rows, { now });
    const bodies = [lines[0] + '\n🚲', lines[2]];
    if (format === 'text') {
      assert.deepEqual(messages.map(m => m.content), bodies.map(body => '甲\n' + body + '\n' + time));
    } else {
      assert.deepEqual(messages.map(m => m.embeds[0]), bodies.map(description =>
        ({ title: '甲', description, color: 0xEDE186, timestamp: now.toISOString() })));
    }
  }
});

const batchSender = send => Object.assign(send, { supportsBatching: true });

test('only the first combined message reserves and requests mentions, including legacy configurations', async () => {
  for (const [audience, mode, prefix] of [
    [{ memberIds: [connectionId] }, 'members', 24],
    [{ mentionMode: 'here', combine: false }, 'here', 6],
    [{ mentionMode: 'everyone' }, 'everyone', 10],
  ]) {
    const config = { ...audience, format: 'text', title: '', content: '{{$json.line}}', showRank: false, showTime: false };
    const rows = [2000 - prefix, 2000].map(size => ({ json: { line: 'x'.repeat(size) } }));
    const calls = [];
    const step = await runNodeStep(discord(config), rows, { sendDiscord: batchSender(async (...args) => calls.push(args)) });
    assert.equal(step.status, 'success', step.error);
    assert.deepEqual(calls.map(([, message, , ids, mode]) => [message.content.length, ids, mode]),
      [[2000 - prefix, audience.memberIds ?? [], mode], [2000, [], 'none']]);
  }
});

test('validate all batches before sending and stop at the first ambiguous transport failure', async () => {
  const node = discord({ format: 'text', title: '', content: '{{$json.line}}', showRank: false, showTime: false });
  const rows = Array.from({ length: 5 }, () => ({ json: { line: 'x'.repeat(1100) } }));
  let sent = 0;
  const options = { sendDiscord: batchSender(async () => { sent++; }) };
  for (const [last, code] of [
    [{ line: 'x'.repeat(2001) }, 'DISCORD_MESSAGE_TOO_LONG'],
    [{}, 'DISCORD_MISSING_FIELD'],
    [{ line: 'https://example.com/api/webhooks/invalid' }, 'DISCORD_UNSAFE_CONTENT'],
  ]) {
    const result = await runNodeStep(node, [...rows.slice(0, 3), { json: last }], options);
    assert.equal(result.error, code);
  }
  assert.equal((await runNodeStep(node, [...rows, rows[0]], options)).error, 'DISCORD_ITEM_LIMIT');
  const restricted = await runNodeStep(node, rows, { sendDiscord: async () => { sent++; } });
  assert.equal(restricted.error, 'DISCORD_MESSAGE_TOO_LONG');
  assert.equal(sent, 0);
  const partial = await runNodeStep(node, rows, { sendDiscord: batchSender(async () => {
    if (++sent === 2) throw Error('private detail');
  }) });
  assert.equal(partial.error, 'DISCORD_PARTIAL_SEND');
  assert.equal(sent, 2);
  const success = await runNodeStep(node, rows, options);
  assert.deepEqual(success.outputItemsByPort.main, [{ json: { sent: 5, items: 5 } }]);
});

test('a second split digest must fit entirely within the remaining workflow budget', async () => {
  const input = Array.from({ length: 3 }, () => ({ json: { line: 'x'.repeat(1100) } }));
  const config = { format: 'text', content: '{{$json.line}}' };
  const graph = { id: 'split', nodes: [trigger(input), discord(config), discord(config, 'second')],
    edges: [edge('trigger-1', 'notify'), edge('trigger-1', 'second')] };
  let sent = 0;
  const run = await runWorkflow(graph, { sendDiscord: batchSender(async () => { sent++; }) });
  assert.equal(run.error, 'DISCORD_ITEM_LIMIT');
  assert.equal(sent, 3);
  const restricted = await runWorkflow(graph, { sendDiscord: async () => { sent++; } });
  assert.equal(restricted.error, 'DISCORD_MESSAGE_TOO_LONG');
  assert.equal(sent, 3);
});

test('batch validation includes mention prefix space before sending any rows', async () => {
  const node = discord({ memberIds: [connectionId], combine: false, format: 'text',
    title: '', content: '{{$json.line}}', showRank: false, showTime: false });
  const rows = [{ json: { line: 'ok' } }, { json: { line: 'x'.repeat(1977) } }];
  let sent = 0;
  const options = { sendDiscord: async () => { sent++; } };
  const blocked = await runNodeStep(node, rows, options);
  assert.equal(blocked.error, 'DISCORD_MESSAGE_TOO_LONG');
  assert.equal(sent, 0);
  rows[1].json.line = 'x'.repeat(1976);
  assert.equal((await runNodeStep(node, rows, options)).status, 'success');
  assert.equal(sent, 2);
});

test('channel notifications are batched, reserve the prefix and never trust upstream mentions', async () => {
  assert.equal(validateDiscordConfig({ memberIds: [connectionId] }), null);
  for (const mentionMode of ['none', 'everyone', 'here', 'all', null])
    assert.equal(validateDiscordConfig({ mentionMode, memberIds: [connectionId] }), 'DISCORD_INVALID_CONFIG');
  assert.equal(validateDiscordConfig({ mentionMode: '{{$json.mode}}' }), 'DISCORD_INVALID_CONFIG');
  const rows = Array.from({ length: 6 }, () => ({ json: { mode: 'everyone', msg: '@here info@example.com' } }));
  for (const mentionMode of ['here', 'everyone']) {
    const config = { mentionMode, combine: false, showTime: false, showRank: false,
      title: '@he\u200bre', content: '@{{$json.mode}} {{$json.msg}}' };
    for (const format of ['text', 'embed']) {
      const calls = [];
      const step = await runNodeStep(discord({ ...config, format }), rows,
        { sendDiscord: async (...args) => calls.push(args) });
      assert.equal(step.status, 'success', step.error);
      assert.equal(calls.length, 1);
      const [, payload, , ids, mode] = calls[0];
      assert.equal(mode, mentionMode);
      assert.deepEqual(ids, []);
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      const body = '＠everyone ＠here info@example.com';
      const lines = Array(6).fill(body).join('\n');
      if (format === 'text') assert.equal(payload.content, '＠he\u200bre\n' + lines);
      else {
        assert.equal(payload.embeds[0].title, '＠he\u200bre');
        assert.equal(payload.embeds[0].description, lines);
      }
    }
    const text = { ...config, title: '', format: 'text', content: 'x'.repeat(2000 - mentionMode.length - 2) };
    assert.equal(buildDiscordMessages(text, items.slice(0, 1)).length, 1);
    assert.throws(() => buildDiscordMessages({ ...text, content: text.content + 'x' }, items.slice(0, 1)),
      /DISCORD_MESSAGE_TOO_LONG/);
  }
});

test('two branches cannot broadcast twice to a connection in one run, subsequent runs can', async () => {
  const graph = { id: 'unique-alert', nodes: [trigger(), discord({ mentionMode: 'everyone' }),
    discord({ mentionMode: 'here' }, 'second')], edges: [edge('trigger-1', 'notify'), edge('trigger-1', 'second')] };
  let sent = 0;
  for (let count = 1; count <= 2; count++) {
    const run = await runWorkflow(graph, { sendDiscord: async () => sent++ });
    assert.equal(run.error, 'DISCORD_BROADCAST_LIMIT');
    assert.equal(sent, count);
  }
});

test('rejects invalid configuration and unsafe expressions without rendering their values', () => {
  for (const content of ['{{$json}}', '{{process.env}}', '{{$json.站點', '{{$json.__proto__}}',
    '{{$json["constructor"]}}', '{{$json.name.toString()}}', '{{$node["n"].first.json.name}}']) {
    assert.equal(validateDiscordConfig({ content }), 'DISCORD_INVALID_TEMPLATE');
  }
  assert.equal(validateDiscordConfig(defaultDiscordConfig), null);
  assert.equal(validateDiscordConfig({ content: '  ' }), 'DISCORD_EMPTY_MESSAGE');
  assert.equal(validateDiscordConfig({ connectionId: 'https://example.com' }), 'DISCORD_INVALID_CONFIG');
  assert.equal(validateDiscordConfig({ webhook: 'not a connection' }), 'DISCORD_INVALID_CONFIG');
  assert.equal(validateDiscordConfig({ combine: 'false' }), 'DISCORD_INVALID_CONFIG');
  assert.equal(validateDiscordConfig({ color: '#oops' }), 'DISCORD_INVALID_COLOR');
  for (const imageUrl of ['http://example.com', 'https:invalid', 'data:image/png;base64,', 'https://user@example.com', 'https://example.com/api/webhooks/']) {
    assert.equal(validateDiscordConfig({ imageUrl }), 'DISCORD_INVALID_IMAGE');
  }
  assert.throws(() => buildDiscordMessages({ content: '{{$json.value}}' }, [
    { json: { value: 'https://example.com/api/v10/webhooks/123/' } },
  ]), { message: 'DISCORD_UNSAFE_CONTENT' });
});

test('checks final message length including heading and rank before delivery', () => {
  const config = { title: '', content: '{{$json.text}}', showRank: false, showTime: false };
  for (const [format, size] of [['text', 2000], ['embed', 4096]]) {
    const rows = [{ json: { text: 'a'.repeat(size) } }];
    assert.equal(buildDiscordMessages({ ...config, format }, rows).length, 1);
    assert.throws(() => buildDiscordMessages({ ...config, format, showRank: true }, rows), { message: 'DISCORD_MESSAGE_TOO_LONG' });
  }
  assert.equal(validateDiscordConfig({ title: 'x'.repeat(257) }), 'DISCORD_MESSAGE_TOO_LONG');
  assert.throws(() => buildDiscordMessages({ ...config, format: 'text', title: 'x' },
    [{ json: { text: 'a'.repeat(1999) } }]), { message: 'DISCORD_MESSAGE_TOO_LONG' });
});

test('empty input and invalid batches never send even the first row', async () => {
  let calls = 0;
  const options = { sendDiscord: async () => { calls++; } };
  const node = discord({ combine: false });
  assert.deepEqual((await runNodeStep(node, [], options)).outputItemsByPort, { main: [] });
  assert.equal((await runNodeStep(node, items)).error, 'DISCORD_UNAVAILABLE');
  assert.equal((await runNodeStep(discord({ connectionId: '' }), items, options)).error, 'DISCORD_NO_CONNECTION');
  assert.equal((await runNodeStep(node, [...items, { json: {} }], options)).error, 'DISCORD_MISSING_FIELD');
  const six = [...items, ...items, ...items];
  assert.equal((await runNodeStep(node, six, options)).error, 'DISCORD_ITEM_LIMIT');
  assert.equal(calls, 0);
  assert.equal((await runNodeStep(discord(), six, options)).status, 'success');
  assert.equal(calls, 1);
});

test('transport failures never expose details, retry automatically, or continue after cancellation', async () => {
  const node = discord({ combine: false });
  for (const code of ['DISCORD_FORBIDDEN', 'DISCORD_RATE_LIMIT', 'DISCORD_UNAVAILABLE', 'DISCORD_CONNECTION_NOT_FOUND', 'private detail']) {
    const step = await runNodeStep(node, items, { sendDiscord: async () => { throw Error(code); } });
    assert.equal(step.error, code === 'private detail' ? 'DISCORD_SEND_FAILED' : code);
    assert.equal(JSON.stringify(step).includes('private detail'), false);
  }
  let calls = 0;
  const partial = await runNodeStep(node, [...items, ...items], { sendDiscord: async () => {
    if (++calls === 2) throw Error('private detail');
  } });
  assert.equal(calls, 2);
  assert.equal(partial.error, 'DISCORD_PARTIAL_SEND');
  const controller = new AbortController();
  const cancelled = await runNodeStep(node, items, { signal: controller.signal, sendDiscord: async () => {
    calls++;
    controller.abort();
  } });
  assert.equal(calls, 3);
  assert.equal(cancelled.status, 'cancelled');
});

test('a workflow shares the five-message budget across branches, but not across runs', async () => {
  const graph = { id: 'shared', nodes: [trigger([...items, items[0]]), discord({ combine: false }), discord({ combine: false }, 'second')],
    edges: [edge('trigger-1', 'notify'), edge('trigger-1', 'second')] };
  for (let round = 0; round < 2; round++) {
    let calls = 0;
    const run = await runWorkflow(graph, { sendDiscord: async () => { calls++; } });
    assert.equal(run.error, 'DISCORD_ITEM_LIMIT');
    assert.equal(calls, 3);
  }
});

test('ignore Discord pins, but reuse a valid upstream delivery when running only the downstream target', async () => {
  const node = discord();
  node.data.pinnedData = createPinnedData({ main: [{ json: { sent: 99 } }] });
  const graph = { id: 'cache', nodes: [trigger(), node, { id: 'out', type: 'output' }],
    edges: [edge('trigger-1', 'notify'), edge('notify', 'out')] };
  let calls = 0;
  const options = { usePinnedData: true, sendDiscord: async () => { calls++; } };
  const first = await runWorkflow(graph, options);
  assert.equal(first.status, 'success', first.error);
  assert.equal(calls, 1);
  assert.deepEqual(first.nodeRuns[2].inputItems[0].json, { sent: 1, items: 2 });
  const next = await runWorkflow(graph, { ...options, targetNodeId: 'out', previousRuns: [first] });
  assert.equal(next.status, 'success', next.error);
  assert.equal(next.nodeRuns[1].reused, true);
  assert.equal(calls, 1);
  assert.deepEqual(next.nodeRuns[2].inputItems[0].json, { sent: 1, items: 2 });

  const direct = await runWorkflow(graph, { ...options, targetNodeId: 'notify', previousRuns: [first] });
  assert.equal(direct.status, 'success', direct.error);
  assert.equal(calls, 2);
  const full = await runWorkflow(graph, { ...options, previousRuns: [first] });
  assert.equal(full.status, 'success', full.error);
  assert.equal(calls, 3);
});
