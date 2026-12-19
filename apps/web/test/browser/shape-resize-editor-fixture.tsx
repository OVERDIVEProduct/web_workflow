import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import * as Y from "yjs";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = "local-shape-resize-integration";
const node: WorkflowNode = { id: "rectangle", type: "stickyNote", position: { x: 0, y: 0 },
  width: 320, height: 280, style: { width: 320, height: 280 },
  data: { label: "縮放整合測試", config: { kind: "shape", shapeIndex: 1, minimumHeight: 280 } } };
Object.assign(window, { readShapeDocument: () => {
  const encoded = localStorage.getItem(`overdrive:template-test:yjs:${id}`);
  if (!encoded) return;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, Uint8Array.from(atob(encoded), char => char.charCodeAt(0)));
    return { nodes: [...doc.getMap<Y.Map<unknown>>("nodes").values()].map(record => JSON.parse(String(record.get("base")))) };
  } finally { doc.destroy(); }
} });
window.fetch = async () => Response.json({}, { status: 404 });
async function start() {
  if (!await readLocalDocument(id)) await createLocalBoard({ id, name: "縮放測試", owner: "self", ownerName: "測試",
    storage: "local", createdAt: Date.now() }, { id, nodes: [node], edges: [] });
  if (!localStorage.getItem(`overdrive:template-test:workflow:${id}`))
    localStorage.setItem(`overdrive:template-test:workflow:${id}`, JSON.stringify({ id, nodes: [node], edges: [] }));
  createRoot(document.getElementById("root")!).render(<MemoryRouter><WorkflowEditor workflowId={id} templateTest /></MemoryRouter>);
}
void start();
