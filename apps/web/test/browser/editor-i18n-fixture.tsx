import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { addLocalDocument, readLocalDocument } from "../../src/features/workflow/localBoardStore";
import { updatePreferences } from "../../src/features/preferences/preferences";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = "demo-draft-editor-i18n";
window.fetch = async () => Response.json({}, { status: 404 });
if (!await readLocalDocument(id)) {
  await addLocalDocument({
    id, edges: [], nodes: [
      { id: "saved", type: "stickyNote", position: { x: 0, y: 0 }, data: { label: "輸入文字", config: { kind: "text" } } },
    ],
  });
}
Object.assign(window, { updatePreferences, readBoard: () => readLocalDocument(id) });
createRoot(document.getElementById("root")!).render(<MemoryRouter><WorkflowEditor workflowId={id} demoMode /></MemoryRouter>);
