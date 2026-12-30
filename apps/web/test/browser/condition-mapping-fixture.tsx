import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import NodeConfigEditor from '../../src/features/workflow/components/NodeConfigEditor';
import NodeDataViewer from '../../src/features/workflow/components/NodeDataViewer';
import { newConditionConfig } from '../../src/features/workflow/nodes/shared/typedConditionForm';
import { getNodeDefinition } from "../../src/features/workflow/nodes/registry";
import type { WorkflowNode, WorkflowNodeKind } from '../../src/features/workflow/types/workflow';
import '../../src/styles/global.css';

const items = [
  { json: { price: 50, stock: 8, name: 'A', identifier: '00123', template: '{{ $json.stock }}', active: false, nested: { 'order.total': [ { '總 金額': 7 } ] } } },
  { json: { price: 150, stock: 12, name: 'B', identifier: '00888', template: 'plain', active: true, nested: { 'order.total': [ { '總 金額': 12 } ] } } },
  { json: { price: 300, stock: 30, name: 'C', identifier: '00007', template: 'ordinary', active: true, nested: { 'order.total': [ { '總 金額': 30 } ] } } },
];
// Autosaving the target's config does not replace the source run in the editor.
// Keep its items stable so a save cannot simulate a new drag/drop origin.
const mappingItems = items.map(i => ({json:{...i.json, url:'https://httpbin.org/anything', values:[1,2], count:2}}));
const source = { id: 'trigger-run', nodeId: 'trigger', status: 'success', inputItems: [], outputItemsByPort: { main: items } };
const branchRun1 = { id: 'branch-run-1', nodeId: 'branch', status: 'success', inputItems: items, outputItemsByPort: { true: items, false: items.slice(0, 1) } };
const branchRun2 = { id: 'branch-run-2', nodeId: 'branch', status: 'success', inputItems: items, outputItemsByPort: { true: items, false: items.slice(1) } };
function Fixture() {
  const params = new URLSearchParams(location.search);
  const requested = params.get('kind');
  const kind = (['filter','if','set','sort','limit','splitOut','httpRequest'].includes(requested ?? '') ? requested : 'filter') as WorkflowNodeKind;
  const s8 = params.get('scenario') === 's8';
  const inputItems = params.get('scenario') === 's9' ? mappingItems : items;
  const currentRun = { id: 'target-run', nodeId: 'node', sourceNodeRunId: branchRun2.id, sourceEdgeId: 'branch-node', status: 'success', inputItems, outputItemsByPort: kind === 'if' ? { true: items, false: [] } : { main: items }, ...(params.get('scenario') === 'condition-error' ? { status: 'failed', errorCode: 'RUN_FAILED', error: 'Condition 1: invalid left operand' } : {}) };
  const edges = [{ id: 'trigger-branch', source: 'trigger', target: 'branch' }, { id: 'branch-node', source: 'branch', target: 'node', sourceHandle: 'true' }];
  const olderBranch = { ...branchRun1, id: 'old-branch', outputItemsByPort: { true: [{json:{price:999}}], false: [] } };
  const olderTarget = { ...currentRun, id: 'old-target', sourceNodeRunId: olderBranch.id, inputItems: olderBranch.outputItemsByPort.true, outputItemsByPort: {main:olderBranch.outputItemsByPort.true} };
  const viewerRunGroups = s8 ? [{ id: 'recent-run', status: 'success', nodeRuns: [source, branchRun1, branchRun2, currentRun], staleNodeIds: new Set<string>(), snapshotEdges: edges }, { id: 'old-run', status: 'success', nodeRuns: [olderBranch, olderTarget], staleNodeIds: new Set(['branch', 'node']), snapshotEdges: edges }] : [];
  const current = useRef<Record<string, unknown>>(kind === 'filter' || kind === 'if' ? newConditionConfig() : getNodeDefinition(kind)?.defaultConfig() ?? {});
  const [node, setNode] = useState<WorkflowNode>({ id: 'node', type: kind, position: { x: 0, y: 0 }, data: { label: kind, config: current.current } });
  return <>
    <output id="saved-config" hidden>{JSON.stringify(current.current)}</output>
    <output id="actual-input" hidden>{JSON.stringify(currentRun.inputItems)}</output>
    <output id="pinned-data" hidden>{JSON.stringify(node.data.pinnedData ?? null)}</output>
    <NodeConfigEditor node={node} workflowId="mapping-regression-fixture" nodeRuns={[currentRun]} allNodeRuns={[source, branchRun1, branchRun2]}
      edges={edges} viewerRunGroups={viewerRunGroups} defaultViewerGroupId={s8 ? 'recent-run' : undefined}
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
const pagination = new URLSearchParams(location.search).get('scenario') === 'pagination';
createRoot(document.getElementById('root')!).render(pagination
  ? <NodeDataViewer items={Array.from({length: 60}, (_, index) => ({json: {station: 'Station ' + (index + 1)}}))} emptyText="No data"/>
  : <Fixture/>);
