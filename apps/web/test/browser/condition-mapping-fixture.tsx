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
function Fixture() {
  const kind = new URLSearchParams(location.search).get('kind') === 'if' ? 'if' : 'filter';
  const current = useRef<Record<string, unknown>>(newConditionConfig());
  const [node, setNode] = useState<WorkflowNode>({ id: 'node', type: kind, position: { x: 0, y: 0 }, data: { label: kind, config: current.current } });
  return <>
    <output id="saved-config" hidden>{JSON.stringify(current.current)}</output>
    <NodeConfigEditor node={node} workflowId="mapping-regression-fixture" allNodeRuns={[source]}
      edges={[{ id: 'edge', source: 'trigger', target: 'node' }]} nodeLabels={{ trigger: 'Manual Trigger' }}
      onClose={() => {}}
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
