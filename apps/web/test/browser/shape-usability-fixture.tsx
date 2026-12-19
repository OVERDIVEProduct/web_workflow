import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlow, type NodeChangeset, type ReactFlowInstance } from "@xyflow/react";
import StickyNoteNode from "../../src/features/workflow/nodes/StickyNoteNode";
import { StickyNoteActionsProvider } from "../../src/features/workflow/nodes/StickyNoteActions";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "../../src/features/workflow/components/editorChrome.css";
import "@xyflow/react/dist/style.css";

const initial = (): WorkflowNode[] => Array.from({ length: 40 }, (_, index) => ({
  id: `shape-${index}`, type: "stickyNote", selected: index === 1,
  position: { x: 100 + index % 5 * 500, y: 100 + Math.floor(index / 5) * 500 },
  width: 320, height: 320,
  data: { label: "置中文字", config: { kind: "shape", shapeIndex: index % 20, textAlign: "left" },
    ...(index >= 20 ? { templateGeometry: { width: 320, height: 320 } } : {}) },
}));
const nodeTypes = { stickyNote: StickyNoteNode };
let currentNodes = initial();
let flow: ReactFlowInstance<WorkflowNode>;
let setNodes: (update: (nodes: WorkflowNode[]) => WorkflowNode[]) => void;
let setReadonly: (value: boolean) => void;
let boundaries = 0;
Object.assign(window, { shapeTest: {
  nodes: () => currentNodes,
  boundaries: () => boundaries,
  select: (id: string) => setNodes(nodes => nodes.map(node => ({ ...node, selected: node.id === id }))),
  patch: (id: string, label: string) => setNodes(nodes => nodes.map(node => node.id === id
    ? { ...node, data: { ...node.data, label } } : node)),
  zoom: (zoom: number) => flow.setViewport({ x: 0, y: 0, zoom }),
  readonly: (value: boolean) => setReadonly(value),
  reset: () => { setNodes(() => initial()); flow.setViewport({ x: 0, y: 0, zoom: 1 }); },
} });

function Fixture() {
  const [nodes, update] = useState(initial);
  const [readonly, updateReadonly] = useState(false);
  currentNodes = nodes;
  setNodes = update;
  setReadonly = updateReadonly;
  return <div className="editor-wrap" style={{ width: 3000, height: 4500 }}>
    <StickyNoteActionsProvider actions={{ readOnly: readonly, canResize: !readonly, canEdit: () => !readonly,
      stopCapture() { boundaries++; }, onEditingChange() {},
      resizeShape(id, rect) {
        if (readonly) return;
        update(nodes => nodes.map(node => node.id !== id ? node : {
          ...node, width: rect.width, height: rect.height, style: { width: rect.width, height: rect.height },
          position: { x: rect.x, y: rect.y },
          data: { ...node.data, ...(node.data.templateGeometry ? { templateGeometry: { width: rect.width, height: rect.height } } : {}) },
        }));
      },
      commitText(id, label) {
        if (readonly) return false;
        update(nodes => nodes.map(node => node.id === id ? { ...node, data: { ...node.data, label } } : node));
      } }}>
      <ReactFlow nodes={nodes} nodeTypes={nodeTypes} onInit={instance => { flow = instance; }}
        onNodesChange={(changes: NodeChangeset<WorkflowNode>) => {
          requestAnimationFrame(() => update(nodes => changes.applyTo(nodes)));
        }}
        edges={[{ id: "connection", source: "shape-0", target: "shape-1", sourceHandle: "out", targetHandle: "in" }]} />
    </StickyNoteActionsProvider>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
