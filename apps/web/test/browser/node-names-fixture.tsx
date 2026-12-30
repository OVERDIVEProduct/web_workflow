import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow } from '@xyflow/react';
import NodeConfigEditor from '../../src/features/workflow/components/NodeConfigEditor';
import { executableNodeKinds } from '../../src/features/workflow/nodes/registry';
import { createWorkflowNode } from '../../src/features/workflow/nodes/workflowNodeFactory';
import { nodeTypes } from '../../src/features/workflow/preview/graphRenderers';
import { updatePreferences } from '../../src/features/preferences/preferences';
import type { WorkflowNode, WorkflowNodeKind } from '../../src/features/workflow/types/workflow';
import '@xyflow/react/dist/style.css';
import '../../src/styles/global.css';

const storageKey = 'test:node-names';
function Fixture() {
  const [nodes, setNodes] = useState<WorkflowNode[]>(() => {
    const stored = localStorage.getItem(storageKey);
    return stored ? JSON.parse(stored) : executableNodeKinds.map((kind, index) =>
      createWorkflowNode(kind, kind, { x: (index % 4) * 190, y: Math.floor(index / 4) * 170 }));
  });
  const [active, setActive] = useState<WorkflowNodeKind | null>(null);
  useEffect(() => { localStorage.setItem(storageKey, JSON.stringify(nodes)); }, [nodes]);
  Object.assign(window, { nodeNamesFixture: { open: setActive, setLanguage: updatePreferences, read: () => structuredClone(nodes) } });
  const selected = nodes.find(node => node.id === active);
  return <>
    <div style={{ width: 1000, height: 700 }}><ReactFlow nodes={nodes} edges={[]} nodeTypes={nodeTypes} fitView /></div>
    {selected && <NodeConfigEditor key={selected.id} node={selected} workflowId="node-names-fixture"
      onClose={() => setActive(null)} onChange={() => selected.data.config ?? {}}
      onNodeLabelChange={label => setNodes(previous => previous.map(node => node.id === selected.id ? { ...node, data: { ...node.data, label } } : node))} />}
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
