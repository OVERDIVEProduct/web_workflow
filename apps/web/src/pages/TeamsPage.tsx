import { useConfirmAction } from '../components/ui/ConfirmAction';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';
import FloatingMenu, { type MenuItem } from '../components/ui/FloatingMenu';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog, { MemberQueue } from '../features/teams/TeamDialog';
import { hasLegacyProjectsForTeam, mutateTeam, mutateProject, refreshTeamData, type Team, type TeamInvitation, type Project } from '../features/teams/teamStore';
import { getRegisteredAccountId } from '../features/profile/api/registrationApi';
import { ROUTES, type TeamRouteState, type TeamOverviewState } from '../app/routes';
import { usePendingTeamInvitations, useTeamData } from '../features/teams/useTeamData';
import ProjectInvitationInbox from '../features/teams/ProjectInvitationInbox';
import { sharingFailure, sharingSuccess } from '../features/workflow/sharingFeedback';
import TeamRoleBadge from '../features/teams/TeamRoleBadge';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

type Dialog = { kind: 'team' | 'project' } | { kind: 'editTeam' | 'deleteTeam'; team: Team } | { kind: 'deleteProject'; project: Project };
const normalizeEmail = (email: string | undefined) => email?.trim().toLocaleLowerCase() ?? '';

function TeamInvitationRow({ invitation, busy, respond }: {
  invitation: TeamInvitation;
  busy: boolean;
  respond: (item: TeamInvitation, action: 'accept' | 'reject') => void;
}) {
  const { language } = usePreferences();
  const { confirm, confirmation } = useConfirmAction();
  const impact = invitation.joinImpact?.split(',') ?? [];
  const projects = impact.includes('project');
  const boards = impact.includes('board');
  const lostShare = impact.includes('lostShare');
  const warning = [
    lostShare && t(language, 's26JoinLostShare'),
    (projects || boards) && t(language, projects && boards ? 's26JoinBothInvites' : projects ? 's26JoinProjectInvites' : 's26JoinBoardInvites'),
    impact.includes('removed') && t(language, 's26JoinRemoved'),
  ].filter(Boolean).join(' ');
  const description = [
    invitation.teamName,
    t(language, invitation.role === '編輯者' ? 'roleEditor' : 'roleViewer'),
    invitation.expiresAt ? new Date(invitation.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW') : t(language, 'neverExpires'),
  ].join(' · ');
  function accept() {
    if (!projects && !boards && !lostShare) return respond(invitation, 'accept');
    confirm({
      title: t(language, 's26JoinConfirm'), detail: description + ' · ' + warning,
      label: t(language, 's26JoinAnyway'), execute: () => respond(invitation, 'accept'),
    });
  }
  return <div>
    {confirmation}
    <div className="team-toolbar">
      <span>{description}</span>
      <button className="team-secondary" disabled={busy} onClick={accept}>{t(language, 'accept')}</button>
      <button className="team-secondary" disabled={busy} onClick={() => confirm({
        title: t(language, 'reject'), detail: invitation.teamName + ' · ' + invitation.email,
        label: t(language, 'reject'), execute: () => respond(invitation, 'reject'),
      })}>{t(language, 'reject')}</button>
    </div>
    {warning && <p className="notice">{warning}</p>}
  </div>;
}

export default function TeamsPage() {
  const { language } = usePreferences();
  const [projectInboxRevision, setProjectInboxRevision] = useState(0);
  const location = useLocation();
  const routeState = (location.state as TeamRouteState | null)?.teamOverview;
  const {data,loading,ready,error}=useTeamData();
  const pendingInvitations = usePendingTeamInvitations(data.invitations);
  const [inviteError,setInviteError]=useState('');
  const [inviteBusy,setInviteBusy]=useState(false);
  const [invitationNotice,setInvitationNotice]=useState('');
  function clearInvitationFeedback() {
    setInviteError('');
    setInvitationNotice('');
  }
  const [expanded, setExpanded] = useState<string[]>(() => routeState?.expanded ?? []);
  const [teamId, setTeamId] = useState(() => routeState?.teamId ?? '');
  const [sort, setSort] = useState(() => routeState?.sort ?? 'newest');
  const [owner, setOwner] = useState(() => routeState?.owner ?? '');
  const [list, setList] = useState(() => routeState?.list ?? true);
  const [inviteEmails, setInviteEmails] = useState<string[]>([]);
  const [pendingEmail, setPendingEmail] = useState('');
  const [selectedProjectTeam,setSelectedProjectTeam]=useState('');
  const [selectedOwner,setSelectedOwner]=useState('');
  const [params] = useSearchParams();
  const query = params.get('q')?.trim().toLocaleLowerCase() ?? '';
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // A refresh may revoke deletion while the confirmation is still open.
  const deletionDenied =
    (dialog?.kind === 'deleteTeam' && !data.teams.some(item => item.id === dialog.team.id && item.canDelete === true)) ||
    (dialog?.kind === 'deleteProject' && !data.projects.some(item => item.id === dialog.project.id && item.canDelete === true));
  useEffect(() => {
    if (deletionDenied) setDialog(null);
  }, [deletionDenied]);
  const navigate = useNavigate();
  const overviewState: TeamOverviewState = { search: location.search, teamId, sort, owner, list, expanded };
  const owners = [...new Set(data.teams.map(team => team.owner))];
  const teams = useMemo(() => data.teams.filter(team => (!teamId || team.id === teamId) && (!owner || team.owner === owner) &&
    (!query || team.name.toLocaleLowerCase().includes(query) || data.projects.some(project => project.teamId === team.id && `${project.name} ${project.description}`.toLocaleLowerCase().includes(query))))
    .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt), [data, owner, query, sort, teamId]);
  const hasUnassignedProjects = data.projects.some(project => !data.teams.some(team => team.id === project.teamId) && (!query || `外部協作專案 ${project.name} ${project.description}`.toLocaleLowerCase().includes(query)) && !owner && !teamId);

  async function save(form: FormData) {
    if (!dialog || deletionDenied) return;
    const name = String(form.get('name') ?? '').trim();
    if (!name && !dialog.kind.startsWith('delete')) throw new Error(t(language, 'nameRequired'));
    if (dialog.kind === 'team') {
      clearInvitationFeedback();
      await mutateTeam('/api/teams','POST',{name,invitations:inviteEmails.map(email=>({email,role:String(form.get('inviteRole')??'檢視者'),duration:String(form.get('duration')??'7d')}))});
      if (inviteEmails.length) setInvitationNotice(sharingSuccess('invite', language));
      setDialog(null);return;
    } else if (dialog.kind === 'project') {
      const teamId = String(form.get('teamId') ?? '');
      const ownerEmail = String(form.get('ownerEmail') ?? '') || undefined;
      if (ownerEmail && !data.teams.find(team => team.id === teamId)?.members.some(member => member.email === ownerEmail)) throw new Error(t(language, 'projectOwnerMustBeTeamMember'));
      await mutateProject('/api/projects','POST',{teamId,name,description:String(form.get('description')??'').trim(),ownerEmail,priority:null,privacy:'Public'});
    } else if (dialog.kind === 'editTeam') {
      await mutateTeam(`/api/teams/${encodeURIComponent(dialog.team.id)}`,'PATCH',{name});
      setDialog(null);return;
    } else if (dialog.kind === 'deleteTeam') {
      if(hasLegacyProjectsForTeam(dialog.team.id))throw Error(t(language, 'legacyTeamProjectsWarning'));
      await mutateTeam(`/api/teams/${encodeURIComponent(dialog.team.id)}`,'DELETE');
      setDialog(null);return;
    } else if (dialog.kind === 'deleteProject') {
      await mutateProject(`/api/projects/${encodeURIComponent(dialog.project.id)}`,'DELETE');
    }
    setDialog(null);
  }

  function projectMenuItems(project: Project): MenuItem[] {
    return [
      ...(project.canManageMembers ? [{ label: t(language, 'memberManagement'), icon: 'members' as const, onSelect: () => navigate(ROUTES.projectMembers(project.id), { state: { teamOverview: overviewState } }) }] : []),
      { label: t(language, 'projectEdit'), icon: 'edit', onSelect: () => navigate(ROUTES.projectEdit(project.id), { state: { teamOverview: overviewState } }) },
      ...(project.canDelete === true ? [{ label: t(language, 'deleteProject'), icon: 'trash' as const, onSelect: () => setDialog({ kind: 'deleteProject', project }) }] : []),
    ];
  }

  async function respond(invitation:TeamInvitation,action:'accept'|'reject'){
    if(inviteBusy)return;
    clearInvitationFeedback();
    setInviteBusy(true);
    const operation = action === 'accept' ? 'accept' : 'decline';
    try {
      await mutateTeam(`/api/team-invitations/${encodeURIComponent(invitation.id)}/${action}`,'POST',{
        expectedRole: invitation.role,
        expectedJoinImpact: action === 'accept' ? invitation.joinImpact : undefined,
      });
      if (action === 'accept' && invitation.joinImpact?.split(',').includes('project')) {
        setProjectInboxRevision(value => value + 1);
      }
      setInvitationNotice(sharingSuccess(operation, language));
    } catch (issue) {
      const { status, code } = issue as { status?: number; code?: string };
      if (status === 404 || status === 410 || (status === 409 && code !== 'TEAM_SESSION_CHANGED')) {
        setInvitationNotice(t(language, status === 409 ? 's26NewerInvitation' : 'requestInvitationGone'));
        await refreshTeamData(true);
      } else {
        setInviteError(sharingFailure(operation, issue, language));
      }
    } finally {
      setInviteBusy(false);
    }
  }
  return <div className="page-container">
    <PageTitle title={t(language, 'teamManagement')} subtitle={t(language, 'manageTeamsProjects')} actions={<div className="team-toolbar"><button className="team-secondary" onClick={() => {setSelectedProjectTeam('');setSelectedOwner('');setDialog({ kind: 'project' });}}>{t(language, 'addProject')}</button><button className="primary-button" onClick={() => { setInviteEmails([]); setPendingEmail(''); setDialog({ kind: 'team' }); }}>{t(language, 'addTeam')}</button></div>} />
    <p className="notice team-preview-note">{t(language, 'teamProjectServerNotice')}</p>
    {loading&&!ready&&<p role="status" className="notice">{t(language, 'loadingTeams')}</p>}
    {error&&<p role="alert" className="notice">{t(language, 'teamQueryFailed')} <button type="button" className="team-secondary" disabled={loading} onClick={()=>void refreshTeamData(true)}>{t(language, 'retry')}</button></p>}
    {inviteError&&<p role="alert">{inviteError}</p>}
    {invitationNotice&&<p role="status">{invitationNotice}</p>}
    {!!pendingInvitations.length && <section className="panel">
      <h3>{t(language, 'teamInvitations')}</h3>
      {pendingInvitations.map(i => <TeamInvitationRow key={`${i.id}/${i.role}/${i.joinImpact}`} invitation={i} busy={inviteBusy} respond={respond} />)}
    </section>}
    <ProjectInvitationInbox key={`${getRegisteredAccountId()}/${projectInboxRevision}`} />
    <section aria-label={t(language, 'teamsAndProjects')}>
      <div className="team-toolbar team-filters">
        <select className="field-control" aria-label={t(language, 'selectTeam')} value={teamId} onChange={event => setTeamId(event.target.value)}>
          <option value="">{t(language, 'defaultOverview')}</option>{data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
        <select className="field-control" aria-label={t(language, 'owner')} value={owner} onChange={event => setOwner(event.target.value)}>
          <option value="">{t(language, 'allOwners')}</option>{owners.map(name => <option key={name}>{name}</option>)}
        </select>
        <select className="field-control" aria-label={t(language, 'sort')} value={sort} onChange={event => setSort(event.target.value)}>
          <option value="newest">{t(language, 'sortNewest')}</option><option value="oldest">{t(language, 'sortOldest')}</option>
          <option value="az">{t(language, 'sortAZ')}</option><option value="za">{t(language, 'sortZA')}</option>
        </select>
        <BoardViewToggle list={list} onChange={setList} label={t(language, 'teamView')} />
      </div>
      {teams.length || hasUnassignedProjects ? <ul className={`team-overview-list${list ? ' team-overview-list-rows' : ''}`}>
        {teams.map(team => {
          const teamMatchesQuery = team.name.toLocaleLowerCase().includes(query);
          const allTeamProjects = data.projects.filter(project => data.teams.some(item => item.id === project.teamId) && project.teamId === team.id)
            .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt);
          const projects = allTeamProjects.filter(project => !query || teamMatchesQuery || `${project.name} ${project.description}`.toLocaleLowerCase().includes(query));
          const isOpen = expanded.includes(team.id);
          const projectOwnerLabel = (project: Project) => {
            if (!project.ownerEmail) return t(language, 'inheritTeamManagement');
            const member = team.members.find(item => normalizeEmail(item.email) === normalizeEmail(project.ownerEmail));
            return member?.name || project.ownerEmail;
          };
          return <li className="panel team-overview-group" key={team.id}>
              <header className={`team-overview-header${isOpen ? ' is-expanded' : ''}`} onClick={() => setExpanded(value => isOpen ? value.filter(id => id !== team.id) : [...value, team.id])}>
              <button type="button" className="team-disclosure" aria-expanded={isOpen}>{isOpen ? <ChevronDown size={19}/> : <ChevronRight size={19}/>}<span><strong>{team.name}</strong><small>{t(language, 'teamProjectOwnerCount', { count: projects.length, owner: team.owner })}</small></span></button>
              <div className="team-role-actions">
                {team.canManage && <div className="team-row-actions" onClick={event => event.stopPropagation()}>
                  <FloatingMenu label={t(language, 'teamMoreOptions', { name: team.name })} items={[
                    { label: t(language, 'memberManagement'), icon: 'members', onSelect: () => navigate(ROUTES.teamMembers(team.id), { state: { teamOverview: overviewState } }) },
                    { label: t(language, 'rename'), icon: 'rename', onSelect: () => setDialog({ kind: 'editTeam', team }) },
                    ...(team.canDelete === true ? [{ label: t(language, 'deleteTeam'), icon: 'trash' as const, onSelect: () => setDialog({ kind: 'deleteTeam', team }) }] : []),
                  ]} />
                </div>}
                <TeamRoleBadge role={team.accessRole} scope="team" />
              </div>
            </header>
            {isOpen && <><ul className={`team-overview-projects ${list ? 'team-project-rows' : 'team-overview-projects-grid'}`}>{projects.length ? projects.slice(0, 5).map(project => {
              const created = project.createdAt > 1_000_000_000_000 ? new Date(project.createdAt).toLocaleDateString('zh-TW') : '';
              return <li className="team-overview-project" key={project.id}>
              <Link className="team-project-main" to={ROUTES.projectBoards(project.id)}>
                <span className="team-project-identity"><strong>{project.name}</strong>
                {(project.privacy === 'Private' || project.priority) && <span className="team-result-badges">{project.privacy === 'Private' && <span className="visibility-badge" data-privacy="Private">{t(language, 'legacyPrivateProject')}</span>}{project.priority && <span className={`privacy-badge priority-badge priority-${project.priority}`}>{t(language, project.priority === 'high' ? 'priorityHigh' : project.priority === 'medium' ? 'priorityMedium' : 'priorityLow')}</span>}</span>}
                </span>
                <span className="team-project-description">{project.description || t(language, 'noProjectDescription')}</span>
              </Link>
              <div className="team-project-row-meta"><small className="team-project-owner">{projectOwnerLabel(project)}</small>{created && <small className="team-project-created">{t(language, 'createdAt', { date: created })}</small>}</div>
              <div className="team-role-actions">
                {project.canManage && <div className="team-row-actions" onClick={event => event.stopPropagation()}>
                  <FloatingMenu label={t(language, 'teamMoreOptions', { name: project.name })} items={projectMenuItems(project)} />
                </div>}
                <TeamRoleBadge role={project.accessRole} scope="project" />
              </div>
            </li>;
            }) : <li className="team-overview-empty">{query ? t(language, 'noProjectsMatchSearch') : t(language, 'teamHasNoProjects')}</li>}</ul>
            {allTeamProjects.length > 5 && <Link className="team-view-all-projects" to={ROUTES.teamProjects(team.id)} state={{ teamOverview: overviewState }}>{t(language, 'viewAllProjectsCount', { count: allTeamProjects.length })}</Link>}
            </>}
          </li>;
        })}
        {(() => {
          const unassigned = owner || teamId ? [] : data.projects.filter(project => !data.teams.some(team => team.id === project.teamId))
            .filter(project => !query || `外部協作專案 ${project.name} ${project.description}`.toLocaleLowerCase().includes(query))
            .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt);
          if (!unassigned.length) return null;
          return <li className="panel team-overview-unassigned" key="unassigned">
            <header><div><strong>{t(language, 'externalCollaborationProjects')}</strong><small>{t(language, 'projectCount', { count: unassigned.length })}</small></div></header>
            <ul className={`team-overview-projects${list ? '' : ' team-overview-projects-grid'}`}>{unassigned.map(project => <li className="team-overview-project" key={project.id}>
              <Link className="team-project-main" to={ROUTES.projectBoards(project.id)}><strong>{project.name}</strong><small>{project.description || t(language, 'noProjectDescription')}</small></Link>
              <div className="team-role-actions">
                {project.canManage && <div className="team-row-actions" onClick={event => event.stopPropagation()}>
                  <FloatingMenu label={t(language, 'teamMoreOptions', { name: project.name })} items={projectMenuItems(project)} />
                </div>}
                <TeamRoleBadge role={project.accessRole} scope="project" />
              </div>
            </li>)}</ul>
          </li>;
        })()}
      </ul> : <p className="panel">{t(language, 'noTeamsMatch')}</p>}
    </section>
    {dialog && !deletionDenied && <TeamDialog title={t(language, dialog.kind === 'team' ? 'createTeam' : dialog.kind === 'project' ? 'createProject' : dialog.kind === 'editTeam' ? 'renameTeam' : dialog.kind === 'deleteTeam' ? 'deleteTeam' : 'deleteProject')} action={t(language, dialog.kind.startsWith('delete') ? 'confirmDelete' : dialog.kind === 'team' || dialog.kind === 'project' ? 'create' : 'save')} danger={dialog.kind.startsWith('delete')} disabled={(dialog.kind === 'project' && !data.teams.length) || (dialog.kind === 'team' && Boolean(pendingEmail.trim()))} onClose={() => setDialog(null)} onSubmit={save}>
      {dialog.kind === 'deleteTeam' ? <p>{t(language, 'deleteTeamPrompt', { name: dialog.team.name })}</p> : dialog.kind === 'deleteProject' ? <p>{t(language, 'deleteNamedProjectPrompt', { name: dialog.project.name })}</p> : <>
        {dialog.kind === 'project' && <label>{t(language, 'teamName')}<select className="field-control" name="teamId" required value={selectedProjectTeam} onChange={e=>{setSelectedProjectTeam(e.target.value);setSelectedOwner('');}}><option value="" disabled>{t(language, 'selectTeam')}</option>{data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>}
        {dialog.kind === 'project' && <label>{t(language, 'projectOwnerOptional')}<select className="field-control" name="ownerEmail" value={selectedOwner} onChange={e=>setSelectedOwner(e.target.value)}><option value="">{t(language, 'inheritTeamManagementDefault')}</option>{(data.teams.find(t=>t.id===selectedProjectTeam)?.members??[]).map(member => <option key={member.userId??member.email} value={member.email}>{member.name || member.email}</option>)}</select></label>}
        <label>{t(language, dialog.kind === 'team' || dialog.kind === 'editTeam' ? 'teamName' : 'projectName')}<input className="field-control" name="name" required maxLength={80} defaultValue={dialog.kind === 'editTeam' ? dialog.team.name : ''}/></label>
        {dialog.kind === 'team' && <section className="team-create-invites" aria-label={t(language, 'addTeamMembers')}>
          <h3>{t(language, 'addTeamMembers')}</h3><p className="notice">{t(language, 'teamInvitationNotice')}</p>
          <label>{t(language, 's26Role')}<select className="field-control" name="inviteRole" defaultValue="檢視者"><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select></label>
          <label>{t(language, 'invitationDuration')}<select className="field-control" name="duration" defaultValue="7d">{[['24h','duration24h'],['3d','duration3d'],['7d','duration7d'],['30d','duration30d'],['forever','neverExpires']].map(([value,key])=><option key={value} value={value}>{t(language, key as 'duration24h'|'duration3d'|'duration7d'|'duration30d'|'neverExpires')}</option>)}</select></label>
          <MemberQueue address={pendingEmail} setAddress={setPendingEmail} emails={inviteEmails} setEmails={setInviteEmails} addLabel={t(language, 'addMember')} />
        </section>}
        {dialog.kind === 'project' && <label>{t(language, 'projectDescriptionOptional')}<textarea className="field-control team-textarea" name="description" maxLength={400}/></label>}
      </>}
    </TeamDialog>}
  </div>;
}
