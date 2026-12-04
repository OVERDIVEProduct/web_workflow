import { useParams, useOutletContext, Link, useNavigate } from 'react-router';
import { useMemo } from 'react';
import { ArrowLeft } from 'lucide-react';
import BoardCards from '../components/ui/BoardCards';
import type { WorkspaceContext } from '../components/layout/AppLayout';
import { readTeamData } from '../features/teams/teamStore';
import { ROUTES } from '../app/routes';

export default function ProjectBoardsPage() {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const { boards, openCreateForProject } = useOutletContext<WorkspaceContext>();
  const data = readTeamData();
  const project = data.projects.find(item => item.id === projectId);
  const team = data.teams.find(item => item.id === project?.teamId);
  const projectBoards = useMemo(() => boards.filter(board => board.projectId === projectId), [boards, projectId]);
  if (!project) return <div className="page-container"><p className="panel">找不到此專案。</p><Link className="team-secondary" to={ROUTES.teams}>返回團隊管理</Link></div>;
  function goBack() {
    const historyIndex = (window.history.state as { idx?: unknown } | null)?.idx;
    if (typeof historyIndex === 'number' && historyIndex > 0) navigate(-1);
    else navigate(ROUTES.teams);
  }
  return <div className="page-container">
    <button type="button" className="project-board-back" onClick={goBack}><ArrowLeft size={16} aria-hidden="true" />返回</button>
    <div className="page-heading project-board-heading">
      <div className="project-board-heading-main">
        <div><h1>{project.name}</h1><p>{team?.name ?? '未歸屬團隊'} · 專案白板</p></div>
      </div>
      <button className="primary-button" onClick={() => openCreateForProject(project.id)}>建立白板</button>
    </div>
    <p className="notice team-preview-note">白板沿用此專案的成員與權限。白板與專案關聯儲存在此瀏覽器。</p>
    <BoardCards boards={projectBoards} />
  </div>;
}
