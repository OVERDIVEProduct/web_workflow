import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import NodeConfigEditor from '../../src/features/workflow/components/NodeConfigEditor';
import { newConditionConfig } from '../../src/features/workflow/nodes/shared/typedConditionForm';
import type { WorkflowNode } from '../../src/features/workflow/types/workflow';
import '../../src/styles/global.css';

const items = [
  { json: { price: 50, stock: 8, name: 'A', identifier: '00123', template: '{{ $json.stock }}', active: false, nested: { 'order.total': [ { '總 金額': 7 } ] } } },
  { json: { price: 150, stock: 12, name: 'B', identifier: '00888', template: 'plain', active: true, nested: { 'order.total': [ { '總 金額': 12 } ] } } },
  { json: { price: 300, stock: 30, name: 'C', identifier: '00007', template: 'ordinary', active: true, nested: { 'order.total': [ { '總 金額': 30 } ] } } },
];
const source = { id: 'trigger-run', nodeId: 'trigger', status: 'success', inputItems: [], outputItemsByPort: { main: items } };
const branchRun1 = { id: 'branch-run-1', nodeId: 'branch', status: 'success', inputItems: items, outputItemsByPort: { true: items, false: items.slice(0, 1) } };
const branchRun2 = { id: 'branch-run-2', nodeId: 'branch', status: 'success', inputItems: items, outputItemsByPort: { true: items, false: items.slice(1) } };
function Fixture() {
  const kind = new URLSearchParams(location.search).get('kind') === 'if' ? 'if' : 'filter';
  const currentRun = { id: 'target-run', nodeId: 'node', sourceNodeRunId: branchRun2.id, sourceEdgeId: 'branch-node', status: 'success', inputItems: items, outputItemsByPort: kind === 'if' ? { true: items, false: [] } : { main: items } };
  const current = useRef<Record<string, unknown>>(newConditionConfig());
  const [node, setNode] = useState<WorkflowNode>({ id: 'node', type: kind, position: { x: 0, y: 0 }, data: { label: kind, config: current.current } });
  return <>
    <output id="saved-config" hidden>{JSON.stringify(current.current)}</output>
    <output id="actual-input" hidden>{JSON.stringify(currentRun.inputItems)}</output>
    <output id="pinned-data" hidden>{JSON.stringify(node.data.pinnedData ?? null)}</output>
    <NodeConfigEditor node={node} workflowId="mapping-regression-fixture" nodeRuns={[currentRun]} allNodeRuns={[source, branchRun1, branchRun2]}
      edges={[{ id: 'trigger-branch', source: 'trigger', target: 'branch' }, { id: 'branch-node', source: 'branch', target: 'node' }]}
      nodeLabels={{ trigger: 'Manual Trigger', branch: 'IF' }}
      onClose={() => {}}
      onPinnedDataChange={(pinnedData) => setNode(n => ({ ...n, data: { ...n.data, pinnedData: pinnedData ?? undefined } }))}
      onChange={(changes, defaults) => {
        const next = { ...current.current, ...defaults };
        for (const change of changes) next[change.key] = change.value;
        current.current = next;
        setNode(n => ({ ...n, data: { ...n.data, config: next } }));
        return next;
      }}/>
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
