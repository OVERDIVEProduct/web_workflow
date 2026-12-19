import { Link, useLocation, useNavigate, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import ProjectMembersEditor, { type ManagedMember } from '../features/teams/ProjectMembersEditor';
import { mutateProject } from '../features/teams/teamStore';
import { useTeamData } from '../features/teams/useTeamData';
import { ROUTES, type TeamRouteState } from '../app/routes';

export default function ProjectMembersPage() {
  const { projectId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState = location.state as TeamRouteState | null;
  const returnPath = returnState?.teamProjects
    ? { pathname: ROUTES.teamProjects(returnState.teamProjects.teamId) }
    : { pathname: ROUTES.teams, search: returnState?.teamOverview?.search ?? '' };
  const {data,loading,ready,error:teamError}=useTeamData();
  const project = data.projects.find(item => item.id === projectId);
  const team = data.teams.find(item => item.id === project?.teamId);
  if (loading && !ready) return <div className="page-container"><p role="status">正在載入團隊…</p></div>;
  if (teamError && !ready) return <div className="page-container"><p role="alert">{teamError}</p></div>;
  if (!project) return <div className="page-container"><p className="panel">找不到此專案。</p><Link className="team-secondary" to={ROUTES.teams}>返回團隊管理</Link></div>;
  if(!project.canManageMembers||!team)return <div className="page-container"><p role="alert">沒有專案成員管理權限。</p><Link to={ROUTES.teams}>返回團隊管理</Link></div>;
  async function save(members: ManagedMember[]) {
    await mutateProject(`/api/projects/${encodeURIComponent(projectId)}/members`,'PUT',{members});
    navigate(returnPath,{state:returnState});
  }
  return <div className="page-container">
    <PageTitle title="專案成員管理" subtitle={`${team?.name ?? '未歸屬團隊'} · ${project.name}`} back={<Link to={returnPath} state={returnState}>{returnState?.teamProjects ? '返回專案列表' : '返回團隊管理'}</Link>} />
    <p className="notice">{project.privacy === 'Public'
      ? '團隊成員會自動加入此專案。個別專案授權可在下方管理。'
      : '團隊擁有者、專案擁有者和指定成員可存取此私人專案。'}</p>
    <ProjectMembersEditor project={project} team={team} onSubmit={save} />
  </div>;
}
