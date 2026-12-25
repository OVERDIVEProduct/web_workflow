import { Link, useLocation, useNavigate, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import ProjectMembersEditor from '../features/teams/ProjectMembersEditor';
import type { ProjectMemberChange } from '../features/teams/projectMemberChanges';
import { mutateProject, readTeamData, refreshTeamData, teamStatus } from '../features/teams/teamStore';
import { getRegisteredAccountId } from '../features/profile/api/registrationApi';
import { useTeamData } from '../features/teams/useTeamData';
import { ROUTES, type TeamRouteState } from '../app/routes';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

export default function ProjectMembersPage() {
  const { language } = usePreferences();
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
  if (loading && !ready) return <div className="page-container"><p role="status">{t(language, 'loadingTeams')}</p></div>;
  if (teamError && !ready) return <div className="page-container"><p role="alert">{teamError}</p></div>;
  if (!project) return <div className="page-container"><p className="panel">{t(language, 'projectNotFound')}</p><Link className="team-secondary" to={ROUTES.teams}>{t(language, 'backToTeamManagement')}</Link></div>;
  if(!project.canManageMembers||!team)return <div className="page-container"><p role="alert">{t(language, 'noProjectMemberManagementPermission')}</p><Link to={ROUTES.teams}>{t(language, 'backToTeamManagement')}</Link></div>;
  async function save(teamId: string, changes: ProjectMemberChange[]) {
    await mutateProject(`/api/projects/${encodeURIComponent(projectId)}/members`,'PATCH',{teamId, changes});
    navigate(returnPath,{state:returnState});
  }
  async function reload() {
    await refreshTeamData(true);
    const latest = readTeamData();
    const project = latest.projects.find(item => item.id === projectId);
    const team = latest.teams.find(item => item.id === project?.teamId);
    if (teamStatus().error || teamStatus().loading || !project?.canManageMembers || !team) throw Error();
    return {project, team};
  }
  return <div className="page-container">
    <PageTitle title={t(language, 'projectMemberManagement')} subtitle={`${team?.name ?? t(language, 'unassignedTeam')} · ${project.name}`} back={<Link to={returnPath} state={returnState}>{returnState?.teamProjects ? t(language, 'backToProjectList') : t(language, 'backToTeamManagement')}</Link>} />
    <p className="notice">{project.privacy === 'Public'
      ? t(language, 'publicProjectMemberNotice')
      : t(language, 'privateProjectMemberNotice')}</p>
    <ProjectMembersEditor key={`${getRegisteredAccountId()}:${project.id}`} project={project} team={team} onSubmit={save} onReload={reload} />
  </div>;
}
