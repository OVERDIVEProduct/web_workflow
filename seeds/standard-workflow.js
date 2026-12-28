import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { runWorkflow } from '../apps/worker/src/engine.js';

// Keep the same shape that the initial Yjs projection stores in workflows.graph_json.
export function standardWorkflow() {
  return {
    nodes: [
      { id: 'trigger', type: 'manualTrigger', position: { x: 80, y: 120 },
        data: { label: '', config: { initialItems: [{ value: 3 }, { value: 7 }] } } },
      { id: 'set', type: 'set', position: { x: 340, y: 120 },
        data: { label: '', config: { fields: [{ name: 'copied', value: '{{$json.value}}' }] } } },
      { id: 'output', type: 'output', position: { x: 600, y: 120 }, data: { label: '', config: {} } },
    ],
    edges: [
      { id: 'e1', source: 'trigger', target: 'set', sourceHandle: 'main' },
      { id: 'e2', source: 'set', target: 'output', sourceHandle: 'main' },
    ],
  };
}

const offline = async () => { throw Error('測試資料檢查不允許外部請求。 / Seed checks cannot send external requests.'); };

export async function verifyStandardWorkflow(boardId, stored, inserted = false) {
  assert.ok(Array.isArray(stored?.nodes) && Array.isArray(stored.edges),
    '一般測試流程格式錯誤。 / Invalid standard workflow.');
  const expected = standardWorkflow();
  if (!isDeepStrictEqual(stored, expected)) {
    assert.ok(!inserted, '新增的測試流程與預設內容不符。 / New standard workflow does not match the fixture.');
    return { verifiedWorkflows: 0, warnings: [
      '一般測試流程已修改，保留原內容並跳過試跑。 / Custom workflow preserved, test skipped.',
    ] };
  }

  // A read-only SQL transaction cannot prevent outbound network effects.
  // Only execute the trusted local fixture, never instructions from the database.
  const result = await runWorkflow({ id: boardId, ...expected }, {
    triggerId: 'trigger', fetchImpl: offline, sendDiscord: offline,
  });
  assert.equal(result.status, 'success', result.error);
  const setRun = result.nodeRuns.find(run => run.nodeId === 'set');
  assert.deepEqual(setRun.outputItemsByPort.main.map(item => item.json.copied), [3, 7]);
  return { verifiedWorkflows: 1, warnings: [] };
}
