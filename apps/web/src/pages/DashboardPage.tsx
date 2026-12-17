import { useState } from "react";
import { Link, useOutletContext } from "react-router";
import { ROUTES } from "../app/routes";
import PageTitle from "../components/ui/PageTitle";
import BoardCards from "../components/ui/BoardCards";
import BoardViewToggle from "../components/ui/BoardViewToggle";
import { useTeamData } from "../features/teams/useTeamData";
import { accountNameKey } from "../features/profile/api/registrationApi";
import type { WorkspaceContext } from "../components/layout/AppLayout";

export default function DashboardPage() {
  const { boards, boardListError, boardListLoading, openCreate } = useOutletContext<WorkspaceContext>();
  const [list, setList] = useState(false);
  const {data:teamData,loading:teamLoading,error:teamError}=useTeamData();
  const name = localStorage.getItem(accountNameKey)?.trim();
  return (
    <div className="page-container dashboard-page">
      <PageTitle
        title={name ? `${name}，歡迎回來！` : "歡迎回來！"}
        actions={
          <button type="button" className="primary-button" onClick={openCreate}>
            建立新白板
          </button>
        }
      />
      {boardListLoading && <p className="notice" role="status">正在載入伺服器白板清單…</p>}
    {boardListError && <p className="notice" role="status">{boardListError}伺服器清單未確認；若保留上次清單，僅供暫時顯示。</p>}
      <div className="stat-grid">
        <Link className="panel stat-card" to={ROUTES.workflows} aria-label="前往白板清單">
          <small>白板數量</small>
          <strong>{boards.length}</strong>
        </Link>
        <Link className="panel stat-card" to={ROUTES.teams} aria-label="前往團隊管理">
          <small>團隊數量</small>
          <strong>{teamLoading?"…":teamError?"—":teamData.teams.length}</strong>
          <small>{teamError?"團隊查詢失敗":"伺服器團隊"}</small>
        </Link>
      </div>
      <section aria-labelledby="recent-boards">
        <div className="section-heading recent-boards-heading">
          <h2 id="recent-boards">最近的白板</h2>
          <div className="recent-boards-actions">
            <Link to={ROUTES.workflows}>查看全部</Link>
            <BoardViewToggle list={list} onChange={setList} />
          </div>
        </div>
        <BoardCards
          list={list}
          boards={[...boards]
            .map((board, index) => ({ board, index }))
            .sort((a, b) => Number(b.board.isFavorite === true) - Number(a.board.isFavorite === true) || (b.board.updatedAt || b.board.createdAt) - (a.board.updatedAt || a.board.createdAt) || a.index - b.index)
            .map(({ board }) => board)
            .slice(0, 5)}
          showMore={boards.length > 5}
        />
      </section>
    </div>
  );
}
