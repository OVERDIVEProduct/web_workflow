import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import * as Y from "yjs";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import { instantiateTemplate } from "../../src/features/workflow/templates/instantiate";
import { boardTemplates } from "../../src/features/workflow/templates/catalog";
import type { WorkflowDocument, WorkflowEdge } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = "local-arrow-font-test";
const graph: WorkflowDocument = { id, nodes: [0, 1, 2].map(index => ({
  id: `node-${index}`, type: "stickyNote", position: { x: index * 400, y: index % 2 * 280 },
  width: 160, height: 160, style: { width: 160, height: 160 },
  data: { label: `節點 ${index + 1}`, config: { kind: "shape", shapeIndex: 1 } },
})), edges: [
  { id: "default", type: "overdrive", source: "node-0", target: "node-1", sourceHandle: "out", targetHandle: "in",
    label: "否", labelStyle: { fill: "#123456" }, style: { stroke: "#B1B1B7", strokeWidth: 2 },
    data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 } },
  { id: "existing", type: "overdrive", source: "node-1", target: "node-2", sourceHandle: "out", targetHandle: "in",
    label: "是", labelStyle: { fontSize: 24, fill: "#654321" }, style: { stroke: "#B1B1B7", strokeWidth: 2 },
    data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 } },
] };
Object.assign(window, {
  arrowSnapshot: () => {
    const encoded = localStorage.getItem(`overdrive:template-test:yjs:${id}`);
    if (!encoded) return [];
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, Uint8Array.from(atob(encoded), character => character.charCodeAt(0)));
      return [...doc.getMap<string>("edges").values()].map(value => JSON.parse(value) as WorkflowEdge);
    } finally { doc.destroy(); }
  },
  templateFontSizes: () => boardTemplates.flatMap(template => instantiateTemplate(template, { x: 0, y: 0 }).edges.map(edge => edge.labelStyle?.fontSize)),
});
window.fetch = async () => Response.json({}, { status: 404 });
async function start() {
  if (!await readLocalDocument(id)) await createLocalBoard({ id, name: "箭頭字級驗收", owner: "self", ownerName: "測試",
    storage: "local", createdAt: Date.now() }, graph);
  if (!localStorage.getItem(`overdrive:template-test:workflow:${id}`))
    localStorage.setItem(`overdrive:template-test:workflow:${id}`, JSON.stringify(graph));
  createRoot(document.getElementById("root")!).render(<MemoryRouter><WorkflowEditor workflowId={id} templateTest /></MemoryRouter>);
}
void start();
