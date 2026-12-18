import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import * as Y from "yjs";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import { projectYjsGraph } from "../../../../packages/shared/src/yjsDurability.js";
import type { WorkflowDocument, WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = "local-selection-resize-test";
const kinds = ["shape", "sticky", "text", "shape", "shape"] as const;
const nodes: WorkflowNode[] = kinds.map((kind, index) => ({
  id: `item-${index}`, type: "stickyNote", position: { x: (index % 3) * 280, y: Math.floor(index / 3) * 300 },
  width: 200, height: 180, style: { width: 200, height: 180 },
  data: { label: index === 0 ? "第一行\n第二行" : `物件 ${index + 1}`, config: { kind, fontSize: 14, shapeIndex: 1 },
    ...(index === 3 ? { templateGeometry: { width: 200, height: 180 } } : {}) },
}));
const graph: WorkflowDocument = { id, nodes, edges: [
  { id: "internal", type: "overdrive", source: "item-0", target: "item-1", sourceHandle: "out", targetHandle: "in",
    label: "是", labelStyle: { fontSize: 12 }, style: { stroke: "#B1B1B7", strokeWidth: 2 }, data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 } },
  { id: "external", type: "overdrive", source: "item-1", target: "item-4", sourceHandle: "out", targetHandle: "in",
    label: "外部", labelStyle: { fontSize: 12 }, style: { stroke: "#B1B1B7", strokeWidth: 2 }, data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 } },
] };
Object.assign(window, { selectionSnapshot: () => {
  const encoded = localStorage.getItem(`overdrive:template-test:yjs:${id}`);
  if (!encoded) return graph;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, Uint8Array.from(atob(encoded), character => character.charCodeAt(0)));
    return projectYjsGraph(doc, true);
  } finally { doc.destroy(); }
} });
window.fetch = async () => Response.json({}, { status: 404 });
async function start() {
  if (!await readLocalDocument(id)) await createLocalBoard({ id, name: "多選縮放驗收", owner: "self", ownerName: "測試",
    storage: "local", createdAt: Date.now() }, graph);
  if (!localStorage.getItem(`overdrive:template-test:workflow:${id}`))
    localStorage.setItem(`overdrive:template-test:workflow:${id}`, JSON.stringify(graph));
  if (!localStorage.getItem(`overdrive:template-test:yjs:${id}`)) {
    const doc = new Y.Doc();
    const records = doc.getMap<Y.Map<unknown>>("nodes");
    for (const node of graph.nodes) {
      const { position, data, ...base } = node;
      const { label, ...restData } = data;
      const record = new Y.Map<unknown>();
      records.set(node.id, record);
      record.set("base", JSON.stringify({ ...base, data: restData }));
      record.set("label", label); record.set("x", position.x); record.set("y", position.y);
    }
    for (const edge of graph.edges) doc.getMap<string>("edges").set(edge.id, JSON.stringify(edge));
    doc.getMap<boolean>("workflowMetadata").set("initialized", true);
    localStorage.setItem(`overdrive:template-test:yjs:${id}`, btoa(Array.from(Y.encodeStateAsUpdate(doc), byte => String.fromCharCode(byte)).join("")));
    doc.destroy();
  }
  createRoot(document.getElementById("root")!).render(<MemoryRouter><WorkflowEditor workflowId={id} templateTest /></MemoryRouter>);
}
void start();
