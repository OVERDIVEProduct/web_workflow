import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { runWorkflow } from '../apps/worker/src/engine.js';
import { nodeKinds } from '../apps/worker/src/nodes/registry.js';
import { CONDITION_VERSION } from '../packages/shared/src/conditionConfig.js';
import travel from './fixtures/demo/travel-registrations.json' with { type: 'json' };
import weather from './fixtures/demo/travel-weather.json' with { type: 'json' };

export const automaticAvailable = nodeKinds.includes('webhookTrigger') && nodeKinds.includes('scheduleTrigger');

// Reproducible, synthetic records. Nothing here reads actual payments or member data.
const rows = (count, build) => Array.from({ length: count }, (_, i) => build(i));
const code = (prefix, i) => prefix + '-' + String(i + 1).padStart(3, '0');
const product = i => ['無線滑鼠', '機械鍵盤', '藍牙耳機', '擴充底座', '行動電源'][i % 5];
const catalog = i => ({ sku: code('SKU', i), product: product(i) });
const samples = {
  orders: () => rows(500, i => ({
    orderId: code('ORD', i), product: product(i), amount: 800 + (i * 137 % 500) * 100,
    status: Math.floor(i / 5) % 5 ? '已付款' : i % 2 ? '已取消' : '待付款',
  })),
  highOrder: () => [
    { orderId: 'SHOP-001', product: '無線滑鼠', quantity: 1, amount: 1290 },
    { orderId: 'SHOP-002', product: '電競筆記型電腦', quantity: 2, amount: 89800 },
  ],
  batch: () => rows(100, i => ({ orderId: code('ORD', i), amount: 3600 + 300 * i })),
  stock: () => rows(100, i => ({ ...catalog(i), stock: i * 37 % 100 })),
  sales: () => rows(100, i => ({ ...catalog(i), unitsSold: 25 + (i * 23 % 100) * 7 })),
  delivery: () => rows(200, i => ({
    trackingId: code('PKG', i), status: i < 50 ? '已送達' : '配送中', daysLate: i < 50 ? 0 : 1 + i % 6,
  })),
  signup: () => structuredClone(travel.registrations),
  registrationStats: () => structuredClone(weather.periods),
  incident: () => [
    { service: '白板同步', severity: 'critical', message: '連續三次無法同步，請檢查協作服務。' },
    { service: '工作流程', severity: 'warning', message: '執行時間超過預期。' },
    { service: '會員登入', severity: 'critical', message: '登入服務逾時，請檢查連線。' },
  ],
  testReport: () => rows(40, i => ({
    caseId: code('QA', i), module: ['登入', '白板', '邀請', '排程', '匯出'][i % 5],
    durationMs: 120 + (i * 17 % 40) * 75, result: i % 13 === 0 ? '待複查' : '通過',
  })),
  expenses: () => rows(30, i => ({
    day: i + 1, category: ['交通', '餐飲', '日用品', '娛樂', '學習'][i % 5],
    amount: 70 + (i * 13 % 30) * 40,
  })),
};

const webhooks = {
  highOrder: ['orders', '兩筆購物訂單', '逐筆拆單'],
  batch: ['orders', '100 筆訂單', '逐筆拆單'],
  signup: ['registrations', '完整模擬名冊', '逐筆核對旅客'],
  incident: ['incidents', '三筆系統事件', '逐筆檢查事件'],
};
const schedules = {
  stock: ['每分鐘檢查', '模擬庫存', 'inventory', { frequency: 'minutes', interval: 1 }],
  sales: ['每日 18:00', '模擬銷量', 'sales', { frequency: 'daily', time: '18:00' }],
  registrationStats: ['每日 08:00', '模擬預報', 'periods', { frequency: 'daily', time: '08:00' }],
};
const rankings = {
  orders: ['amount', 10, '金額由高到低', '高額訂單排行'],
  sales: ['unitsSold', 10, '銷量由高到低', '熱銷商品排行'],
  testReport: ['durationMs', 5, '耗時由長到短', '優先優化清單'],
  expenses: ['amount', 5, '金額由高到低', '本月大額支出'],
};

// Isolate the previous edition's inputs and routes, including its opt-in Discord examples.
const legacySignup = () => rows(300, i => ({ registrationId: code('REG', i), confirmed: i >= 60, age: 16 + i % 8 }));
const legacyDays = () => [28, 45, 52, 31, 62, 48, 34].map((registrations, i) => ({
  date: '12/' + (14 + i), registrations,
}));

function sampleRows(key, legacy) {
  if (!Object.hasOwn(samples, key)) throw Error('Unknown Demo workflow');
  if (legacy && key === 'signup') return legacySignup();
  if (legacy && key === 'registrationStats') return legacyDays();
  const records = samples[key]();
  if (!legacy && key === 'highOrder') records[0].sku = 'SKU-066';
  return records;
}

function scheduleFor(key, legacy) {
  return legacy && key === 'registrationStats'
    ? ['每日 09:00', '七日報名人數', 'days', { frequency: 'daily', time: '09:00' }] : schedules[key];
}

// The downloadable JSON and the embedded Set / initialItems use the same data.
export function sampleData(key, { legacy = false } = {}) {
  const records = sampleRows(key, legacy);
  const field = webhooks[key]?.[0] ?? scheduleFor(key, legacy)?.[2];
  return field ? { [field]: records } : records;
}

const rule = (field, type, operator, value) => ({
  type, operator, left: { kind: 'path', segments: [field] },
  ...(value === undefined ? {} : { right: { kind: 'literal', value } }),
});
const condition = (...conditions) => ({
  conditionVersion: CONDITION_VERSION, combine: 'and', typeValidation: 'strict', ignoreCase: false, conditions,
});
const assign = (name, value, keepOtherFields = false) => ({
  keepOtherFields, fields: [{ name, value, valueMode: 'fixed' }],
});

export function automationGraph(key, automatic = false, { legacy = false } = {}) {
  const data = sampleData(key, { legacy });
  const scheduleInfo = scheduleFor(key, legacy);
  const nodes = [], edges = [];
  function add(id, type, label, config = {}, from = nodes.at(-1), sourceHandle = 'main', y = 0) {
    const node = { id, type, position: { x: from ? from.position.x + 180 : 0, y }, data: { label, config } };
    nodes.push(node);
    if (from) connect(from, node, sourceHandle);
    return node;
  }
  function connect(from, to, sourceHandle) {
    edges.push({
      id: `${from.id}-${to.id}`, source: from.id, target: to.id, sourceHandle,
      type: 'overdrive', style: { stroke: '#798BA4', strokeWidth: 2 }, data: { arrowEnd: 1 },
    });
  }

  const useEvents = automatic && automaticAvailable;
  if (webhooks[key]) {
    const [field, label, splitLabel] = legacy && key === 'signup'
      ? ['registrations', '300 筆報名', '拆分報名名單'] : webhooks[key];
    let preview;
    if (useEvents) {
      // Offset the fork so the real event path passes below the preview's Set node.
      const start = add('trigger', 'webhookTrigger', '接收批次資料', { method: 'POST' }, null, 'main', 88);
      // Manual preview has an empty body and headers. Real POSTs always include Content-Type.
      // "empty" alone also matches null or missing fields.
      preview = add('preview', 'if', '手動試跑？', condition(
        ...(legacy ? [] : [rule('headers', 'object', 'exists'), rule('body', 'object', 'exists')]),
        rule('headers', 'object', 'empty'), rule('body', 'object', 'empty')), start, 'main', 88);
      add('sample', 'set', label, assign('body', data), preview, 'true');
    } else {
      add('trigger', 'manualTrigger', label, { initialItems: [{ body: data }] });
    }
    const split = add('split', 'splitOut', splitLabel,
      { fieldPath: 'body.' + field, includeOtherFields: false }, nodes.at(-1), 'main', preview ? 200 : 0);
    if (preview) connect(preview, split, 'false');
  } else if (useEvents && scheduleInfo) {
    const [label, sampleLabel, fieldPath, schedule] = scheduleInfo;
    add('trigger', 'scheduleTrigger', label, { ...schedule, timeZone: 'Asia/Taipei' });
    add('sample', 'set', sampleLabel, assign(fieldPath, data[fieldPath]));
    const splitLabel = key === 'registrationStats' ? (legacy ? '逐日拆分' : '逐時段拆分') : '拆分商品';
    add('split', 'splitOut', splitLabel, { fieldPath, includeOtherFields: false });
  } else {
    const labels = {
      orders: '500 筆訂單', stock: '100 筆庫存', sales: '100 筆銷售統計', delivery: '200 筆物流紀錄',
      registrationStats: scheduleInfo?.[1], testReport: '40 項測試', expenses: '30 筆消費',
    };
    add('trigger', 'manualTrigger', labels[key], { initialItems: scheduleInfo ? data[scheduleInfo[2]] : data });
  }

  const ranking = legacy && key === 'registrationStats'
    ? ['registrations', 3, '依報名人數排序', '報名高峰日'] : rankings[key];
  if (ranking) {
    const [field, count, order, output] = ranking;
    if (key === 'orders') add('filter', 'filter', '只留已付款', condition(rule('status', 'string', 'eq', '已付款')));
    add('sort', 'sort', order, { fields: [{ field, direction: 'desc' }] });
    add('limit', 'limit', `取前 ${count} 筆`, { count, position: 'first' });
    add('output', 'output', output);
  } else if (key === 'registrationStats') {
    add('filter', 'filter', '降雨機率超過 60%', condition(
      rule('pop', 'number', 'gt', 60), rule('pop', 'number', 'lte', 100)));
    add('output', 'output', '需要討論雨備的時段');
  } else if (key === 'signup' && !legacy) {
    // In strict mode notEmpty keeps both true and false, but rejects a missing paid field.
    add('filter', 'filter', '核對團號與名冊', condition(
      rule('tripId', 'string', 'eq', 'YL-0515'), rule('registrationId', 'string', 'notEmpty'),
      rule('traveler', 'string', 'notEmpty'), rule('paid', 'boolean', 'notEmpty')));
    const paid = add('decision', 'if', '已付款？', condition(rule('paid', 'boolean', 'isTrue')));
    add('true', 'output', '已付款', {}, paid, 'true');
    add('false', 'output', '待付款', {}, paid, 'false', 200);
  } else if (key === 'incident') {
    add('filter', 'filter', '僅限重大異常', condition(rule('severity', 'string', 'eq', 'critical')));
    add('output', 'output', '待處理事件');
  } else if (key === 'stock') {
    add('filter', 'filter', '庫存低於 10', condition(rule('stock', 'number', 'lt', 10)));
    add('sort', 'sort', '缺貨優先', { fields: [{ field: 'stock', direction: 'asc' }] });
    add('output', 'output', '補貨清單');
  } else {
    if (key === 'signup') add('filter', 'filter', '已完成報名', condition(rule('confirmed', 'boolean', 'isTrue')));
    if (key === 'delivery') add('filter', 'filter', '尚未送達', condition(rule('status', 'string', 'eq', '配送中')));
    const order = key === 'highOrder' || key === 'batch';
    const [title, criteria, yes, no] = {
      batch: ['達三萬元？', rule('amount', 'number', 'gte', 30000), '人工審核', '一般處理'],
      delivery: ['延遲超過三天？', rule('daysLate', 'number', 'gt', 3), '優先追蹤', '一般追蹤'],
      signup: ['已滿 18 歲？', rule('age', 'number', 'gte', 18), '符合資格', '未滿 18 歲'],
    }[order ? 'batch' : key];
    const branch = add('decision', 'if', title, condition(criteria));
    for (const [port, label, y] of [['true', yes, 0], ['false', no, 200]]) {
      if (order) {
        const set = add('mark-' + port, 'set', label, assign('action', label, true), branch, port, y);
        add(port, 'output', label + '清單', {}, set, 'main', y);
      } else {
        add(port, 'output', label, {}, branch, port, y);
      }
    }
  }
  return { nodes, edges };
}

export async function checkAutomation(key, graph, { legacy = false } = {}) {
  assert.ok(graph.nodes.every(node => node.type !== 'httpRequest' && node.type !== 'discord'),
    'Demo 不允許外部請求 / External requests disabled');
  // Import assigns new IDs. Match each specific Output by its unique label, not execution order.
  const triggers = graph.nodes.filter(node => node.type.endsWith('Trigger'));
  assert.equal(triggers.length, 1);
  const template = automationGraph(key, triggers[0].type !== 'manualTrigger', { legacy });
  const outputs = graph.nodes.filter(node => node.type === 'output');
  assert.equal(outputs.length, template.nodes.filter(node => node.type === 'output').length);
  const run = await runWorkflow({ ...graph, id: 'demo-' + key }, {
    triggerId: triggers[0].id, fetchImpl: async () => { throw Error('Demo network access disabled'); },
  });
  assert.equal(run.status, 'success', 'Demo 流程執行失敗 / Workflow failed: ' + key);
  function expect(id, expected) {
    const label = template.nodes.find(node => node.id === id && node.type === 'output').data.label;
    const output = outputs.find(node => node.data.label === label);
    assert.ok(output, 'Demo 找不到輸出節點 / Missing output: ' + key + '/' + id);
    const items = run.nodeRuns.filter(step => step.nodeId === output.id)
      .flatMap(step => step.inputItems.map(item => item.json));
    assert.ok(isDeepStrictEqual(items, expected), 'Demo 輸出不符 / Unexpected output: ' + key + '/' + id);
  }
  const data = sampleRows(key, legacy);
  switch (key) {
    case 'orders': return expect('output', data.filter(row => row.status === '已付款').sort((a, b) => b.amount - a.amount).slice(0, 10));
    case 'sales': return expect('output', data.sort((a, b) => b.unitsSold - a.unitsSold).slice(0, 10));
    case 'registrationStats':
      if (legacy) return expect('output', data.sort((a, b) => b.registrations - a.registrations).slice(0, 3));
      assert.ok(data.every(row => Number.isFinite(row.pop) && row.pop >= 0 && row.pop <= 100));
      return expect('output', data.filter(row => row.pop > 60));
    case 'testReport': return expect('output', data.sort((a, b) => b.durationMs - a.durationMs).slice(0, 5));
    case 'expenses': return expect('output', data.sort((a, b) => b.amount - a.amount).slice(0, 5));
    case 'incident': return expect('output', data.filter(row => row.severity === 'critical'));
    case 'stock': return expect('output', data.filter(row => row.stock < 10).sort((a, b) => a.stock - b.stock));
    case 'highOrder':
    case 'batch':
      expect('true', data.filter(row => row.amount >= 30000).map(row => ({ ...row, action: '人工審核' })));
      return expect('false', data.filter(row => row.amount < 30000).map(row => ({ ...row, action: '一般處理' })));
    case 'delivery':
      expect('true', data.filter(row => row.status === '配送中' && row.daysLate > 3));
      return expect('false', data.filter(row => row.status === '配送中' && row.daysLate <= 3));
    case 'signup':
      if (!legacy) {
        assert.equal(new Set(data.map(row => row.registrationId)).size, data.length);
        assert.ok(data.every(row => row.tripId === 'YL-0515' && typeof row.paid === 'boolean'));
        expect('true', data.filter(row => row.paid));
        return expect('false', data.filter(row => !row.paid));
      }
      expect('true', data.filter(row => row.confirmed && row.age >= 18));
      return expect('false', data.filter(row => row.confirmed && row.age < 18));
  }
}
