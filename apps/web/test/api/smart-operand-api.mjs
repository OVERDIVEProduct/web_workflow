// Run from project root: node --experimental-strip-types apps/web/test/api/smart-operand-api.mjs
// Starts an isolated loopback execution API. No database, external network or credentials needed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { operandFromMapping, parsePastedOperand } from '../../src/features/workflow/nodes/shared/smartOperandInput.ts';

const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const api = spawn(process.execPath, [fileURLToPath(new URL('../../../api/src/executionServer.js', import.meta.url))], {
  env: { ...process.env, API_PORT: String(port), NODE_ENV: "development", OVERDRIVE_LOCAL_EXECUTION_DEV: "1", OVERDRIVE_ANONYMOUS_DEV: "0", EXECUTION_BIND_HOST: "127.0.0.1" }, stdio: ['ignore', 'pipe', 'pipe'],
});
const exited = once(api, 'exit');
let output = '';
api.stdout.on('data', b => output += b);
api.stderr.on('data', b => output += b);
const base = `http://127.0.0.1:${port}`;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { const response = await fetch(base + '/health'); if (response.ok) { ready = true; break; } } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);
  const items = [{ json: { stock: 3.14, qty: 4, template: '{{ $json.stock }}' } },
    { json: { stock: 12, qty: 8, template: 'ordinary' } }];
  const path = key => operandFromMapping({ segments: [key], types: ['number'] });
  const fixed = (key, value) => operandFromMapping({ segments: [key], types: [typeof value], valueSource: { value } });
  const cfg = (left, right, operator = 'gte', type = 'number') => ({ conditionVersion: 2, combine: 'and', typeValidation: 'strict', ignoreCase: false, conditions: [{ type, operator, left, right }] });
  const scenarios = [
    ['dynamic both', cfg(path('stock'), path('qty')), [1]],
    ['drag actual sample', cfg(path('stock'), fixed('stock', 3.14)), [0, 1]],
    ['clipboard decimal', cfg(path('stock'), parsePastedOperand('3.14', 'number', path('qty'))), [0, 1]],
    ['clipboard expression', cfg(path('stock'), parsePastedOperand('{{ $json.stock }}', 'number', fixed('stock', 3.14)), 'eq'), [0, 1]],
    ['expression-looking literal', cfg(path('template'), fixed('template', '{{ $json.stock }}'), 'eq', 'string'), [0]],
    ['legacy', { conditions: [{ field: 'stock', operator: 'gt', value: 5 }] }, [1]],
  ];
  let count = 0;
  async function step(type, config) {
    const response = await fetch(base + '/api/steps', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ node: { id: 'node', type, data: { label: type, config } }, inputItems: items }) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  for (const type of ['filter', 'if']) {
    const yes = type === 'filter' ? 'main' : 'true', no = type === 'filter' ? 'discarded' : 'false';
    for (const [label, config, expected] of scenarios) {
      const result = await step(type, config);
      assert.equal(result.status, 'success', JSON.stringify(result));
      assert.deepEqual(result.outputItemsByPort[yes], expected.map(i => items[i]), `${type} ${label}`);
      assert.equal(result.outputItemsByPort[no].length, items.length - expected.length);
      console.log(`PASS ${type}: ${label}`); count++;
    }
    const result = await step(type, cfg(path('stock'), parsePastedOperand('{{ $json.stock', 'number', fixed('stock', 3.14))));
    assert.equal(result.status, 'failed');
    assert.match(result.error, /invalid right operand/);
    console.log(`PASS ${type}: invalid expression rejected`); count++;
  }
  assert.equal(count, 14);
  console.log(`API ${count}/${count} passed`);
} finally {
  api.kill();
  await exited;
}
