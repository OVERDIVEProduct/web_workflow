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

const id = "local-yellow-connect-test";
const specs = [
  ["source", "sticky", 420, 340, 200, 180], ["left", "sticky", 60, 340, 180, 180],
  ["right", "shape", 860, 340, 200, 180], ["top", "shape", 420, 40, 200, 160],
  ["bottom", "text", 420, 720, 200, 80], ["template", "shape", 860, 40, 160, 160],
] as const;
const nodes: WorkflowNode[] = specs.map(([name, kind, x, y, width, height]) => ({
  id: name, type: "stickyNote", position: { x, y }, width, height, style: { width, height },
  data: { label: name, config: { kind, shapeIndex: 1, fontSize: 14 },
    ...(name === "template" ? { templateGeometry: { width, height } } : {}) },
}));
const graph: WorkflowDocument = { id, nodes, edges: [] };
Object.assign(window, { yellowSnapshot: () => {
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
  if (!await readLocalDocument(id)) await createLocalBoard({ id, name: "黃色點連線驗收", owner: "self", ownerName: "測試",
    storage: "local", createdAt: Date.now() }, graph);
  if (!localStorage.getItem(`overdrive:template-test:workflow:${id}`))
    localStorage.setItem(`overdrive:template-test:workflow:${id}`, JSON.stringify(graph));
  if (!localStorage.getItem(`overdrive:template-test:yjs:${id}`)) {
    const doc = new Y.Doc();
    const records = doc.getMap<Y.Map<unknown>>("nodes");
    for (const node of nodes) {
      const { position, data, ...base } = node;
      const { label, ...restData } = data;
      const record = new Y.Map<unknown>(); records.set(node.id, record);
      record.set("base", JSON.stringify({ ...base, data: restData }));
      record.set("label", label); record.set("x", position.x); record.set("y", position.y);
    }
    doc.getMap<boolean>("workflowMetadata").set("initialized", true);
    localStorage.setItem(`overdrive:template-test:yjs:${id}`, btoa(Array.from(Y.encodeStateAsUpdate(doc), byte => String.fromCharCode(byte)).join("")));
    doc.destroy();
  }
  createRoot(document.getElementById("root")!).render(<MemoryRouter><WorkflowEditor workflowId={id} templateTest /></MemoryRouter>);
}
void start();
