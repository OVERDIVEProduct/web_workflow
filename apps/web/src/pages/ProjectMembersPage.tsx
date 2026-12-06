import { useMemo } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import ProjectMembersEditor, { type ManagedMember } from '../features/teams/ProjectMembersEditor';
import { readTeamData, writeTeamData } from '../features/teams/teamStore';
import { ROUTES, type TeamRouteState } from '../app/routes';

export default function ProjectMembersPage() {
  const { projectId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState = location.state as TeamRouteState | null;
  const returnPath = returnState?.teamProjects
    ? { pathname: ROUTES.teamProjects(returnState.teamProjects.teamId) }
    : { pathname: ROUTES.teams, search: returnState?.teamOverview?.search ?? '' };
  const data = useMemo(readTeamData, []);
  const project = data.projects.find(item => item.id === projectId);
  const team = data.teams.find(item => item.id === project?.teamId);
  if (!project) return <div className="page-container"><p className="panel">找不到此專案。</p><Link className="team-secondary" to={ROUTES.teams}>返回團隊管理</Link></div>;
  function save(members: ManagedMember[]) {
    const next = { ...data,
      projects: data.projects.map(item => item.id === projectId ? {
        ...item,
        authorizedMemberEmails: members.filter(member => member.source === 'team').map(member => member.email),
        authorizedMemberRoles: Object.fromEntries(members.filter(member => member.source === 'team').map(member => [member.email, member.role])),
        externalMembers: members.filter(member => member.source === 'external').map(({ email, role }) => ({ email, role })),
      } : item),
      teams: data.teams.map(item => ({ ...item, members: item.members.filter(member => member.projectId !== projectId) })),
    };
    writeTeamData(next);
    navigate(returnPath, { state: returnState });
  }
  return <div className="page-container">
    <PageTitle title="專案成員管理" subtitle={`${team?.name ?? '未歸屬團隊'} · ${project.name}`} actions={<Link className="team-secondary" to={returnPath} state={returnState}>{returnState?.teamProjects ? '返回專案列表' : '返回團隊管理'}</Link>} />
    <p className="notice">成員與權限僅套用於此專案；白板沿用專案權限。資料目前儲存在此瀏覽器。</p>
    <ProjectMembersEditor project={project} team={team} onSubmit={save} />
  </div>;
}
