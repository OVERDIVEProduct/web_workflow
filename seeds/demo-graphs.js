import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { runWorkflow } from '../apps/worker/src/engine.js';
import { CONDITION_VERSION } from '../packages/shared/src/conditionConfig.js';
import { discordHint } from './demo-discord.js';

// Canvas connectors use named handles. Workflow inputs use the unnamed handle.
function connectSteps(steps) {
  return steps.slice(1).map(({ id: target }, index) => {
    const source = steps[index].id;
    return { id: `${source}-${target}`, source, target, sourceHandle: 'main',
      type: 'overdrive', style: { stroke: '#798BA4', strokeWidth: 2 }, data: { arrowEnd: 1 } };
  });
}

const item = (id, label, x, y, width, height, config) => ({
  id, type: 'stickyNote', position: { x, y }, width, height,
  data: { label, config: { color: '#263445', textAlign: 'center', ...config } },
});

export function discussionBoard() {
  const shape = (shapeIndex, backgroundColor) => ({
    kind: 'shape', shapeIndex, backgroundColor, borderColor: '#8797AA', borderWidth: 2, fontSize: 19, bold: true,
  });
  const arrow = (source, target, label) => ({
    id: `${source}-${target}`, type: 'overdrive', source, target, sourceHandle: 'out', targetHandle: 'in',
    label, style: { stroke: '#798BA4', strokeWidth: 2 }, data: { arrowPath: 0, arrowEnd: 1 },
  });
  const nodes = [
    item('title', '首頁提案　｜　快到目的地了，哪裡可以還車？', 80, 16, 880, 54,
      { kind: 'text', fontSize: 28, bold: true }),
    item('destination', '選擇目的地', 98, 136, 210, 90, shape(0, '#CBE1FF')),
    item('available', '還有空位？', 386, 102, 234, 158, shape(3, '#FFF2A8')),
    item('return', '前往還車', 735, 88, 215, 72, shape(2, '#BDEEDD')),
    item('alternative', '改找附近站點', 735, 202, 215, 72, shape(2, '#FFD3A8')),
    item('idea-0', '出發前\n\n先選目的地，再看附近\n有哪些站點。', 80, 318, 264, 158,
      { kind: 'sticky', backgroundColor: '#DCEBFF', fontSize: 18 }),
    item('idea-1', '快到站時\n\n把剩餘車位放大，\n一眼就知道能不能還。', 388, 318, 264, 158,
      { kind: 'sticky', backgroundColor: '#FFF2A8', fontSize: 18 }),
    item('idea-2', '遇到滿站\n\n推薦有空位的鄰站，\n優先列出車位多的站。', 696, 318, 264, 158,
      { kind: 'sticky', backgroundColor: '#BDEEDD', fontSize: 18 }),
    item('test-title', '還車推薦試跑　／　3 個模擬站點，排除滿站後依空位排序', 80, 508, 880, 44,
      { kind: 'text', fontSize: 21, bold: true }),
  ];
  const steps = [
    ['trigger', 'manualTrigger', '附近三站', { initialItems: [
      { name: '捷運科技大樓站', spaces: 3 }, { name: '師大公園', spaces: 0 }, { name: '大安森林公園', spaces: 8 },
    ] }],
    ['filter', 'filter', '排除滿站', {
      conditionVersion: CONDITION_VERSION, combine: 'and', typeValidation: 'strict', ignoreCase: false,
      conditions: [{ type: 'number', operator: 'gt', left: { kind: 'path', segments: ['spaces'] },
        right: { kind: 'literal', value: 0 } }],
    }],
    ['sort', 'sort', '空位多的站優先', { fields: [{ field: 'spaces', direction: 'desc' }] }],
    ['set', 'set', '整理還車資訊', { keepOtherFields: false, fields: [
      { name: '站點', value: '{{$json.name}}', valueMode: 'expression' },
      { name: '可還車位', value: '{{$json.spaces}}', valueMode: 'expression' },
    ] }],
    ['output', 'output', '還車推薦', {}],
  ].map(([id, type, label, config], index) => ({ id, type, position: { x: 94 + 180 * index, y: 588 }, data: { label, config } }));
  const edges = [
    arrow('destination', 'available', ''), arrow('available', 'return', '有'), arrow('available', 'alternative', '沒有'),
    ...connectSteps(steps),
  ];
  return { nodes: [...nodes, ...steps], edges, groups: [] };
}

// Simulated station readings for the offline board. Never pin these on the live HTTP node.
export const demoStations = [
  { sna: '大安森林公園', sarea: '大安區', available_rent_bikes: 11, available_return_bikes: 17 },
  { sna: '臺北市政府', sarea: '信義區', available_rent_bikes: 32, available_return_bikes: 8 },
  { sna: '捷運科技大樓站', sarea: '大安區', available_rent_bikes: 24, available_return_bikes: 6 },
  { sna: '師大公園', sarea: '大安區', available_rent_bikes: 3, available_return_bikes: 15 },
  { sna: '國立臺灣大學', sarea: '大安區', available_rent_bikes: 19, available_return_bikes: 21 },
  { sna: '美術公園', sarea: '中山區', available_rent_bikes: 26, available_return_bikes: 4 },
  { sna: '捷運大安站', sarea: '大安區', available_rent_bikes: 7, available_return_bikes: 13 },
  { sna: '臺北市立圖書館總館', sarea: '大安區', available_rent_bikes: 15, available_return_bikes: 5 },
];

const stationUrl = 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json';

// The five-person workspace shares one reading between two independent queues.
// A station can be in both, so neither an IF nor the inspection-only discarded port applies.
export function dispatchFlow(key) {
  if (!['live', 'commute', 'offline'].includes(key)) throw Error('Unknown dispatch board');
  const offline = key === 'offline';
  const step = (id, type, label, config, column, y) => ({
    id, type, position: { x: column * 200, y }, data: { label, config },
  });
  const rule = (field, operator, value) => ({
    type: typeof value, operator, left: { kind: 'path', segments: [field] }, right: { kind: 'literal', value },
  });
  const filter = (...conditions) => ({
    conditionVersion: CONDITION_VERSION, combine: 'and', typeValidation: 'strict', ignoreCase: false, conditions,
  });
  const nodes = [key === 'commute'
    ? step('trigger', 'scheduleTrigger', '每日早上八點', {
        frequency: 'daily', time: '08:00', timeZone: 'Asia/Taipei',
      }, 0, 100)
    : step('trigger', 'manualTrigger', offline ? '載入模擬站點' : '開始巡檢', {
        initialItems: offline ? structuredClone(demoStations) : [{}],
      }, 0, 100)];
  if (!offline) nodes.push(step('http', 'httpRequest', 'YouBike 即時站點', {
    method: 'GET', url: stationUrl, urlMode: 'fixed', responseFormat: 'json',
    auth: 'None', query: [], headers: [], bodyEnabled: false, timeout: 10000,
  }, 1, 100));
  const district = step('filter', 'filter', '只看大安區', filter(rule('sarea', 'eq', '大安區')), nodes.length, 100);
  nodes.push(district);
  const edges = connectSteps(nodes);
  const column = nodes.length;
  const fields = [
    ['站點', 'sna'], ['行政區', 'sarea'], ['可借車輛', 'available_rent_bikes'], ['可還車位', 'available_return_bikes'],
  ];
  if (!offline) fields.push(['sno', 'sno']);
  for (const [id, field, label, target, y] of [
    ['rent', 'available_rent_bikes', '可借車輛', '待補車站點', 0],
    ['return', 'available_return_bikes', '可還車位', '待移車站點', 200],
  ]) {
    const branch = [
      step(id + '-filter', 'filter', label + ' ≤ 5', filter(
        rule(field, 'gte', 0), rule(field, 'lte', 5),
      ), column, y),
      step(id + '-sort', 'sort', label + '由少到多', { fields: [{ field, direction: 'asc' }] }, column + 1, y),
      step(id + '-set', 'set', id === 'rent' ? '整理補車資料' : '整理移車資料', {
        keepOtherFields: false,
        fields: fields.map(([name, path]) => ({ name, value: '{{$json.' + path + '}}', valueMode: 'expression' })),
      }, column + 2, y),
      step(id + '-output', 'output', target, {}, column + 3, y),
    ];
    nodes.push(...branch);
    edges.push(...connectSteps([district, ...branch]));
  }
  return { nodes, edges, groups: [] };
}

// Check the two queues separately. A board JSON round-trip assigns new node IDs.
export async function checkDispatch(key, graph) {
  const expected = dispatchFlow(key);
  const nodes = graph.nodes.filter(node => node.type !== 'stickyNote');
  const sources = items => items.filter(node => node.type.endsWith('Trigger') || node.type === 'httpRequest')
    .map(node => [node.type, node.data.config]).sort(([a], [b]) => a.localeCompare(b));
  const offline = key === 'offline';
  assert.ok(nodes.every(node => expected.nodes.some(item => item.type === node.type)) &&
    isDeepStrictEqual(sources(nodes), sources(expected.nodes)),
    '站點來源已變更，未執行。 / Station source changed. Skipped execution.');
  let requests = 0;
  const run = await runWorkflow({ ...graph, id: 'demo-' + key }, {
    triggerId: nodes.find(node => node.type.endsWith('Trigger')).id,
    fetchImpl: async (url, options) => {
      requests++;
      assert.ok(!offline && options.method === 'GET' && url.href === stationUrl);
      return Response.json(demoStations);
    },
  });
  assert.equal(run.status, 'success', '站點調度試跑失敗。 / Dispatch trial failed.');
  assert.equal(requests, offline ? 0 : 1);
  const outputs = nodes.filter(node => node.type === 'output');
  assert.equal(outputs.length, 2);
  for (const [label, name] of [['待補車站點', '師大公園'], ['待移車站點', '臺北市立圖書館總館']]) {
    const output = outputs.find(node => node.data.label === label);
    assert.ok(output, label);
    const rows = run.nodeRuns.filter(step => step.nodeId === output.id)
      .flatMap(step => step.inputItems.map(item => item.json));
    const station = demoStations.find(row => row.sna === name);
    const expectedRow = {
      站點: name, 行政區: station.sarea, 可借車輛: station.available_rent_bikes, 可還車位: station.available_return_bikes,
    };
    if (!offline) expectedRow.sno = station.sno;
    assert.ok(isDeepStrictEqual(rows, [expectedRow]), label + ' 結果不符。 / Unexpected station list.');
  }
}

export function demoFlow(offline = false, scheduled = false) {
  if (offline && scheduled) throw Error('Offline Demo is manual only');
  const nodes = [];
  function step(id, type, label, config) {
    nodes.push({ id, type, position: { x: 80 + nodes.length * 200, y: 160 }, data: { label, config } });
  }

  if (scheduled) {
    step('trigger', 'scheduleTrigger', '每日早上八點', {
      frequency: 'daily', time: '08:00', timeZone: 'Asia/Taipei',
    });
  } else {
    step('trigger', 'manualTrigger', offline ? '載入模擬站點' : '開始查詢', {
      initialItems: offline ? structuredClone(demoStations) : [{}],
    });
  }
  if (!offline) {
    step('http', 'httpRequest', 'YouBike 即時資料', {
      method: 'GET',
      url: stationUrl,
      urlMode: 'fixed', responseFormat: 'json', auth: 'None', query: [], headers: [],
      bodyEnabled: false, timeout: 10000,
    });
  }
  step('filter', 'filter', '只看大安區', {
    conditionVersion: CONDITION_VERSION, combine: 'and', typeValidation: 'strict', ignoreCase: false,
    conditions: [{
      type: 'string', operator: 'eq',
      left: { kind: 'path', segments: ['sarea'] },
      right: { kind: 'literal', value: '大安區' },
    }],
  });
  step('sort', 'sort', '可借數由多到少', {
    fields: [{ field: 'available_rent_bikes', direction: 'desc' }],
  });
  step('limit', 'limit', '取前五站', { count: 5, position: 'first' });
  step('set', 'set', '整理站點資訊', {
    keepOtherFields: false,
    fields: [
      { name: '站點', value: '{{$json.sna}}', valueMode: 'expression' },
      { name: '行政區', value: '{{$json.sarea}}', valueMode: 'expression' },
      { name: '可借車輛', value: '{{$json.available_rent_bikes}}', valueMode: 'expression' },
      { name: '可還車位', value: '{{$json.available_return_bikes}}', valueMode: 'expression' },
    ],
  });
  step('output', 'output', '借車推薦', {});

  const edges = connectSteps(nodes);
  const xOf = id => nodes.find(node => node.id === id).position.x;
  const width = xOf('output') - xOf('trigger') + 132;
  nodes.push({
    id: 'ranking-title', type: 'stickyNote', position: { x: 80, y: 32 }, width,
    data: { label: scheduled ? '每日通勤情報　／　台北時間 08:00' :
      offline ? '大安區可借車輛前五站  /  離線模擬' : '大安區哪裡有車？  /  YouBike 可借車輛前五站',
      config: { kind: 'text', fontSize: 36, bold: true, textAlign: 'center', color: '#263445' } },
  });
  const phases = [
    ['trigger', offline ? 'trigger' : 'http', offline ? '01　載入資料' : '01　讀取臺北市即時站點', '#FFF2A8'],
    ['filter', 'limit', '02　篩選大安區，按可借數量排序', '#BDEEDD'],
    ['set', 'output', '03　整理欄位，輸出前五站', '#CBE1FF'],
  ];
  const notes = offline ? [
    '8 筆模擬資料\n\n大安區 6 站，另有信義區、\n中山區各 1 站。',
    '6 站符合條件\n\n其他行政區的車再多，\n也不列入大安區排行。',
    '5 站入選\n\n第一名是捷運科技大樓站，\n有 24 輛車可借。',
  ] : [
    scheduled ? '每日 08:00\n\n先手動試跑，確認資料後\n再啟用自動觸發。' :
      '資料來源\n\n每次執行都向臺北市查詢\n最新的 YouBike 站點資料。',
    '通勤情境\n\n在大安區找車，\n優先看可借車輛最多的站。',
    '借車推薦\n\n點開輸出節點，查看站名、\n行政區、可借車輛與可還車位。',
  ];
  for (const [index, [start, end, label, backgroundColor]] of phases.entries()) {
    nodes.push({
      id: 'phase-' + start, type: 'stickyNote', position: { x: xOf(start) - 21, y: 330 },
      width: xOf(end) - xOf(start) + 174, height: 86,
      data: { label, config: { kind: 'shape', shapeIndex: 2, backgroundColor, borderWidth: 0, fontSize: 22, bold: true, color: '#263445' } },
    });
    const noteWidth = (width - 112) / 3;
    nodes.push(item('idea-' + index, notes[index], 80 + index * (noteWidth + 56), 470, noteWidth, 200,
      { kind: 'sticky', backgroundColor, fontSize: offline ? 20 : 23 }));
  }
  if (!offline) nodes.push(discordHint(scheduled ? 'commute' : 'live', 80, 714, width));
  return { nodes, edges, groups: [] };
}
