import { useState } from "react";
import { Link, useOutletContext } from "react-router";
import { ROUTES } from "../app/routes";
import PageTitle from "../components/ui/PageTitle";
import BoardCards from "../components/ui/BoardCards";
import BoardViewToggle from "../components/ui/BoardViewToggle";
import { useTeamData } from "../features/teams/useTeamData";
import { accountNameKey } from "../features/profile/api/registrationApi";
import type { WorkspaceContext } from "../components/layout/AppLayout";
import { usePreferences } from "../features/preferences/preferences";
import { t } from "../features/preferences/translations";

export default function DashboardPage() {
  const { language } = usePreferences();
  const { boards, boardListError, boardListLoading, openCreate } = useOutletContext<WorkspaceContext>();
  const [list, setList] = useState(false);
  const {data:teamData,loading:teamLoading,error:teamError}=useTeamData();
  const name = localStorage.getItem(accountNameKey)?.trim();
  return (
    <div className="page-container dashboard-page">
      <PageTitle
        title={name ? `${name}，${t(language, "welcomeBack")}` : t(language, "welcomeBack")}
        actions={
          <button type="button" className="primary-button" onClick={openCreate}>
            {t(language, "createNewBoard")}
          </button>
        }
      />
      {boardListLoading && <p className="notice" role="status">{t(language, "loadingBoardList")}</p>}
    {boardListError && <p className="notice" role="status">{boardListError}{t(language, "boardListUnconfirmed")}</p>}
      <div className="stat-grid">
        <Link className="panel stat-card" to={ROUTES.workflows} aria-label={t(language, "goToBoardList")}>
          <small>{t(language, "boardCount")}</small>
          <strong>{boards.length}</strong>
        </Link>
        <Link className="panel stat-card" to={ROUTES.teams} aria-label={t(language, "goToTeamManagement")}>
          <small>{t(language, "teamCount")}</small>
          <strong>{teamLoading?"…":teamError?"—":teamData.teams.length}</strong>
          <small>{t(language, teamError ? "teamQueryFailed" : "serverTeams")}</small>
        </Link>
      </div>
      <section aria-labelledby="recent-boards">
        <div className="section-heading recent-boards-heading">
          <h2 id="recent-boards">{t(language, "recentBoards")}</h2>
          <div className="recent-boards-actions">
            <Link to={ROUTES.workflows}>{t(language, "viewAll")}</Link>
            <BoardViewToggle list={list} onChange={setList} />
          </div>
        </div>
        <BoardCards
          list={list}
          allowOwnership={boards.some(board => board.canMove)}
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
