import { MemoryRouter } from "react-router";
import { createRoot } from "react-dom/client";
import WorkflowEditor from "../features/workflow/components/WorkflowEditor";
import "@xyflow/react/dist/style.css";
import "../styles/global.css";

const testWorkflowId = "template-dev-board";

function TemplateTestPage() {
  return (
    <main className="template-test-page">
      <header className="template-test-header"><h1>白板範本測試</h1></header>
      <MemoryRouter><WorkflowEditor workflowId={testWorkflowId} templateTest /></MemoryRouter>
    </main>
  );
}

export function mountTemplateTestPage() {
  if (!import.meta.env.DEV || location.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(location.hostname)) return;
  createRoot(document.getElementById("root")!).render(<TemplateTestPage />);
}
