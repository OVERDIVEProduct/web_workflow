import { useState } from "react";
import { refreshBoardsFromServer } from "../features/workflow/boards";
import { guestAccess } from "../features/workflow/api/anonymousSession";
import { useParams } from "react-router";
import WorkflowEditor from "../features/workflow/components/WorkflowEditor";

export default function WorkflowPage() {
  const { id } = useParams<{ id: string }>();
  const [token, setToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("guest"));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  if (!id) return <p>找不到工作流程 ID。</p>;
  if (token) return <section className="panel"><h2>匿名訪客邀請</h2><p>接受後可編輯此正式白板，修改將存入白板擁有者的 MySQL 資料。不可執行或管理白板。</p><button type="button" className="primary-button" disabled={pending} onClick={async()=>{setPending(true);try{await guestAccess(id,"redeem",token);window.history.replaceState(null,"",window.location.pathname+window.location.search);setToken(null);void refreshBoardsFromServer(true).catch(()=>{});}catch(error){setError(error instanceof Error ? error.message : "接受邀請失敗。");}finally{setPending(false);}}}>{pending?"驗證中…":"接受邀請"}</button>{error&&<p role="alert">{error}</p>}</section>;
  return (
    <section className="workflow-page" aria-label={`團隊協作白板 ${id}`}>
      <WorkflowEditor key={id} workflowId={id} />
    </section>
  );
}
