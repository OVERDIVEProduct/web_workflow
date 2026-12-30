import { usePageTitle } from '../app/PageTitles';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog from '../features/teams/TeamDialog';
import { mutateProject } from '../features/teams/teamStore';
import { projectOwnerCandidates } from '../features/teams/projectMemberChanges';
import { useTeamData } from '../features/teams/useTeamData';
import { ROUTES, type TeamRouteState } from '../app/routes';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

export default function ProjectEditPage() {
  const { language } = usePreferences();
  const { projectId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState = location.state as TeamRouteState | null;
  const returnPath = returnState?.teamProjects
    ? { pathname: ROUTES.teamProjects(returnState.teamProjects.teamId) }
    : { pathname: ROUTES.teams, search: returnState?.teamOverview?.search ?? '' };
  const [error, setError] = useState('');
  const [busy,setBusy]=useState(false);
  const [selectedTeam,setSelectedTeam]=useState<string|null>(null);
  const [selectedOwner,setSelectedOwner]=useState<string|null>(null);
  const [privacyConfirmation, setPrivacyConfirmation] = useState<FormData | null>(null);
  const {data,loading,ready,error:teamError}=useTeamData();
  const project = data.projects.find(item => item.id === projectId);
  usePageTitle('pageTitleProjectEdit', project?.name);
  const team = data.teams.find(item => item.id === project?.teamId);
  const canChangeOwnership = project?.canDelete === true;
  useEffect(() => {
    if (!canChangeOwnership) {
      setSelectedTeam(null);
      setSelectedOwner(null);
      setPrivacyConfirmation(null);
    }
  }, [canChangeOwnership]);
  if (loading && !ready) return <div className="page-container"><p role="status">{t(language, 'loadingTeams')}</p></div>;
  if (teamError && !ready) return <div className="page-container"><p role="alert">{teamError}</p></div>;
  if (!project) return <div className="page-container"><p className="panel">{t(language, 'projectNotFound')}</p><Link className="team-secondary" to={ROUTES.teams}>{t(language, 'backToTeamManagement')}</Link></div>;
  if (!project.canManage) return <div className="page-container"><p role="alert">{t(language, 'noProjectManagementPermission')}</p><Link to={ROUTES.teams}>{t(language, 'backToTeamManagement')}</Link></div>;
  const currentProject = project;
  const projectPrivacy = currentProject.privacy ?? 'Private';
  const activeTeam = (canChangeOwnership ? selectedTeam : null) ?? project.teamId;
  const activeOwner = (canChangeOwnership ? selectedOwner : null) ?? project.ownerEmail ?? '';
  const members = projectOwnerCandidates(project, data.teams.find(item => item.id === activeTeam));
  const missingOwner = Boolean(activeOwner) && !members.some(member => member.email === activeOwner);
  const ownerUnavailable = missingOwner && (activeTeam !== project.teamId || activeOwner !== project.ownerEmail);
  async function save(form: FormData) {
    if(busy)return;setBusy(true);setError('');
    try {
    const name = String(form.get('name') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    const teamId = canChangeOwnership ? String(form.get('teamId') ?? '') : currentProject.teamId;
    // A roster refresh must not turn a stale selection into a transfer to the team.
    if (canChangeOwnership && ownerUnavailable) throw Error(t(language, 's26OwnerUnavailable'));
    // An explicit empty owner selection returns management to the team.
    const ownerEmail = canChangeOwnership && selectedOwner !== null ? String(form.get('ownerEmail') ?? activeOwner) : undefined;
    const privacy = canChangeOwnership ? String(form.get('privacy') ?? projectPrivacy) : projectPrivacy;
    if (!name) throw Error(t(language, 'projectNameRequired'));
    await mutateProject(`/api/projects/${encodeURIComponent(projectId)}`,'PATCH',{
      name,description,teamId,ownerEmail,privacy,
      priority:String(form.get('priority')||'')||null,
    });
    navigate(returnPath, { state: returnState });
    } catch(e){
    const code = (e as { code?: string }).code;
    setError(code === 'PROJECT_DESTINATION_OWNER_EXCLUDED'
      ? t(language, 's26DestinationOwnerExcluded') : code === 'PROJECT_OWNER_EXCLUDED'
        ? t(language, 's26ProjectOwnerExcluded') : e instanceof Error ? e.message : t(language, 'saveFailed'));
      setPrivacyConfirmation(null);
    } finally {setBusy(false);}
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (canChangeOwnership && String(form.get('privacy') ?? projectPrivacy) !== projectPrivacy) {
      setPrivacyConfirmation(form);
      return;
    }
    save(form);
  }
  return <div className="page-container">
    <PageTitle title={t(language, 'projectEdit')} subtitle={`${team?.name ?? t(language, 'unassignedTeam')} · ${project.name}`} back={<Link to={returnPath} state={returnState}>{returnState?.teamProjects ? t(language, 'backToProjectList') : t(language, 'backToTeamManagement')}</Link>} />
    <form className="panel project-edit-form" onSubmit={submit}>
      <label>{t(language, 'teamName')}<select className="field-control" name="teamId" required disabled={!canChangeOwnership} value={activeTeam} onChange={e=>{setSelectedTeam(e.target.value);setSelectedOwner('');}}>{!team && <option value={project.teamId}>{project.teamName??t(language, 'owningTeam')}</option>}{data.teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>{t(language, 'projectOwnerOptional')}<select className="field-control" name="ownerEmail" disabled={!canChangeOwnership} value={activeOwner} onChange={e=>setSelectedOwner(e.target.value)}>
        <option value="">{t(language, 'inheritTeamManagementDefault')}</option>
        {missingOwner && <option value={activeOwner} disabled={ownerUnavailable}>{ownerUnavailable ? t(language, 's26OwnerUnavailable') : activeOwner}</option>}
        {members.map(member=><option key={member.userId??member.email} value={member.email}>{member.name||member.email}</option>)}
      </select></label>
      <label>{t(language, 'projectName')}<input className="field-control" name="name" required maxLength={80} defaultValue={project.name}/></label>
      <label>{t(language, 'projectDescriptionOptional')}<textarea className="field-control team-textarea" name="description" maxLength={400} defaultValue={project.description}/></label>
      {projectPrivacy === 'Private' && <>
        <p className="notice">{t(language, 'legacyPrivateProjectNotice')}</p>
        {canChangeOwnership && project.canManageMembers && <label>{t(language, 'projectPrivacy')}<select key={projectPrivacy + canChangeOwnership} className="field-control" name="privacy" defaultValue={projectPrivacy}><option value="Private">{t(language, 'privateAuthorizedOnly')}</option><option value="Public">{t(language, 'restoreTeamProjectAccess')}</option></select></label>}
      </>}
      <label>{t(language, 'priority')}<select className="field-control" name="priority" defaultValue={project.priority ?? ''}><option value="">{t(language, 'noLabel')}</option><option value="high">{t(language, 'priorityHigh')}</option><option value="medium">{t(language, 'priorityMedium')}</option><option value="low">{t(language, 'priorityLow')}</option></select></label>
      {error && <p role="alert">{error}</p>}
      <div className="team-toolbar"><button type="submit" disabled={busy} className="primary-button">{busy?t(language, 'saving'):t(language, 'save')}</button><Link className="team-secondary" to={returnPath} state={returnState}>{t(language, 'cancel')}</Link></div>
    </form>
    {canChangeOwnership && privacyConfirmation && <TeamDialog title={t(language, 'confirmPrivacyChange')} action={t(language, 'confirmChange')} onClose={() => setPrivacyConfirmation(null)} onSubmit={() => save(privacyConfirmation)}>
      <p>{t(language, 'confirmProjectPrivacy', { privacy: privacyConfirmation.get('privacy') === 'Private' ? t(language, 'private') : t(language, 'public') })}</p>
    </TeamDialog>}
  </div>;
}
