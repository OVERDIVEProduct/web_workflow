import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Outlet, BrowserRouter, Route, Routes, useParams } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import "@xyflow/react/dist/style.css";
import "../../src/styles/global.css";
function Layout() {
  const [workflowHeader, setHeader] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div ref={setHeader} style={{ display: "flex", height: 60 }} />
      <Outlet context={{ workflowHeader }} />
    </>
  );
}

function Board() {
  const { id, draftId } = useParams();
  const boardId = id ?? draftId;
  return (
    boardId && (
      <section
        className="workflow-page"
        style={{ height: "calc(100vh - 60px)" }}
      >
        <WorkflowEditor key={boardId} workflowId={boardId} demoMode={Boolean(draftId)} />
      </section>
    )
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <Routes>
      <Route element={<Layout />}>
        <Route path="/workflows/:id" element={<Board />} />
        <Route path="/demo/drafts/:draftId" element={<Board />} />
      </Route>
    </Routes>
  </BrowserRouter>,
);
