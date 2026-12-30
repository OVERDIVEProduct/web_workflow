import { usePageTitle } from '../app/PageTitles';
import { useParams, useOutletContext, Link, useNavigate } from 'react-router';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import BoardCards from '../components/ui/BoardCards';
import type { WorkspaceContext } from '../components/layout/AppLayout';
import { useTeamData } from '../features/teams/useTeamData';
import { ROUTES } from '../app/routes';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

const PROJECT_BOARDS_PAGE_SIZE = 15;

export default function ProjectBoardsPage() {
  const { language } = usePreferences();
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const { boards, boardListError, boardListLoading, openCreateForProject } = useOutletContext<WorkspaceContext>();
  const [page, setPage] = useState(1);
  const {data,loading,error}=useTeamData();
  const project = data.projects.find(item => item.id === projectId);
  usePageTitle('pageTitleBoards', project?.name);
  const team = data.teams.find(item => item.id === project?.teamId);
  const projectBoards = useMemo(() => boards.filter(board => board.projectId === projectId)
    .sort((a, b) => Number(b.isFavorite === true) - Number(a.isFavorite === true)), [boards, projectId]);
  const totalPages = Math.max(1, Math.ceil(projectBoards.length / PROJECT_BOARDS_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageBoards = useMemo(
    () => projectBoards.slice((currentPage - 1) * PROJECT_BOARDS_PAGE_SIZE, currentPage * PROJECT_BOARDS_PAGE_SIZE),
    [currentPage, projectBoards],
  );

  useEffect(() => {
    setPage(1);
  }, [projectId]);

  useEffect(() => {
    if (page !== currentPage) setPage(currentPage);
  }, [currentPage, page]);
  if (!project && (loading||error)) return <div className="page-container"><p role="status">{error||t(language, 'loadingProject')}</p></div>;
  if (!project) return <div className="page-container"><p className="panel">{t(language, 'projectNotFound')}</p><Link className="team-secondary" to={ROUTES.teams}>{t(language, 'backToTeamManagement')}</Link></div>;
  function goBack() {
    // The board editor may be the immediate history entry when this page is
    // opened from its project link. This page's parent is always Team Management.
    navigate(ROUTES.teams);
  }
  return <div className="page-container">
    <button type="button" className="project-board-back" onClick={goBack}><ArrowLeft size={16} aria-hidden="true" />{t(language, 'back')}</button>
    <div className="page-heading project-board-heading">
      <div className="project-board-heading-main">
        <div><h1>{project.name}</h1><p>{team?.name ?? project.teamName ?? t(language, 'owningTeam')} · {t(language, 'projectBoards')}</p></div>
      </div>
      {project.canCreateBoard&&<button className="primary-button" onClick={() => openCreateForProject(project.id)}>{t(language, 'navCreateBoard')}</button>}
    </div>
    <p className="notice team-preview-note">{t(language, 'projectBoardsServerNotice')}</p>
    {boardListLoading && <p className="notice" role="status">{t(language, 'loadingBoardList')}</p>}
    {boardListError && <p className="notice" role="status">{boardListError}{t(language, 'boardListUnconfirmed')}</p>}
    <BoardCards boards={pageBoards} allowOwnership={pageBoards.some(board => board.canMove)} />
    {projectBoards.length > PROJECT_BOARDS_PAGE_SIZE && <footer className="team-pagination project-boards-pagination">
      <span>{t(language, 'pageOf', { page: currentPage, pageCount: totalPages })}</span>
      <nav aria-label={t(language, 'boardPagination')} className="team-pagination-controls">
        <button type="button" className="team-secondary" disabled={currentPage === 1} onClick={() => setPage(value => Math.max(1, value - 1))}>{t(language, 'previousPage')}</button>
        {Array.from({ length: totalPages }, (_, index) => index + 1).map(pageNumber => <button type="button" key={pageNumber} className={`team-page-number${pageNumber === currentPage ? ' is-current' : ''}`} aria-current={pageNumber === currentPage ? 'page' : undefined} onClick={() => setPage(pageNumber)}>{pageNumber}</button>)}
        <button type="button" className="team-secondary" disabled={currentPage === totalPages} onClick={() => setPage(value => Math.min(totalPages, value + 1))}>{t(language, 'nextPage')}</button>
      </nav>
    </footer>}
  </div>;
}
