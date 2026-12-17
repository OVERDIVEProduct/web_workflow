import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { ROUTES } from "../app/routes";
import WorkflowEditor from "../features/workflow/components/WorkflowEditor";

export default function WorkflowPage() {
  const { id } = useParams<{ id: string }>();
  useEffect(() => {
    // Old anonymous invitation links can no longer grant access.
    if (new URLSearchParams(window.location.hash.slice(1)).has("guest"))
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);
  if (!id) return <p>找不到工作流程 ID。</p>;
  if (id === "demo" || id.startsWith("local-")) return <section className="panel"><p>正式工作區不再開啟本機或示範白板；原資料保留，未進行清除。</p><Link to={ROUTES.workflows}>返回白板清單</Link></section>;
  return <section className="workflow-page" aria-label={`團隊協作白板 ${id}`}>
    <WorkflowEditor key={id} workflowId={id} />
  </section>;
}
