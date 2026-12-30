import { useCallback, useEffect, useRef, useState } from 'react';
import { usePendingTeamInvitations } from './useTeamData';
import { useInvitationCheck } from './useInvitationCheck';
import { useConfirmAction } from '../../components/ui/ConfirmAction';
import UserAvatar from '../../components/ui/UserAvatar';
import { getRegisteredAccountId } from '../profile/api/registrationApi';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import { sharingSuccess } from '../workflow/sharingFeedback';
import { requestFailureKey } from '../errors/requestFailure';
import MemberActionMenu, { InvitationActions } from './MemberActionMenu';
import MemberGroup, { RemovedMembersLink } from './MemberGroup';
import { memberSnapshot, projectMemberEdit, projectRecipientIssue, removedProjectMembers, type ManagedMember, type ProjectMemberChange } from './projectMemberChanges';
import { getProjectInvitations, mutateProject, type Project, type ProjectInvitation, type ProjectMemberRole, type Team } from './teamStore';

type DisplayMember = ManagedMember & { inherited?: boolean; rawRole?: string };
type Tab = 'members' | 'invitations' | 'removed';

export default function ProjectMembersEditor({ project, team, onSubmit, onReload, refreshFailed }: {
  project: Project;
  team: Team;
  refreshFailed: boolean;
  onSubmit: (teamId: string, changes: ProjectMemberChange[]) => Promise<void>;
  onReload: () => Promise<{ project: Project; team: Team }>;
}) {
  const { language } = usePreferences();
  const { confirm, confirmation } = useConfirmAction();
  const [snapshot, setSnapshot] = useState(() => memberSnapshot(project, team));
  const { teamId, initial: members, roster: memberByEmail } = snapshot;
  const [invitations, setInvitations] = useState<ProjectInvitation[]>([]);
  const [invitationsFailed, setInvitationsFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('members');
  const [query, setQuery] = useState('');
  const [showInvite, setShowInvite] = useState(false);
  const [email, setEmail] = useState('');
  const [rejoiningId, setRejoiningId] = useState<string>();
  const [role, setRole] = useState<ProjectMemberRole>('檢視者');
  const [duration, setDuration] = useState('7d');
  const [editingId, setEditingId] = useState<string>();
  const [editingRole, setEditingRole] = useState<ProjectMemberRole | 'inherit'>('檢視者');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const disabled = busy || conflict || refreshFailed;

  const invitationRequest = useRef(0);
  const refreshInvitations = useCallback(async () => {
    const current = ++invitationRequest.current;
    try {
      const items = await getProjectInvitations(project.id);
      if (current !== invitationRequest.current) return;
      setInvitations(items);
      setInvitationsFailed(false);
    } catch {
      if (current === invitationRequest.current) setInvitationsFailed(true);
    }
  }, [project.id]);
  useEffect(() => {
    void refreshInvitations();
    return () => { ++invitationRequest.current; };
  }, [project, refreshInvitations]);

  async function saveMember(member: DisplayMember, nextRole: ManagedMember['role']) {
    if (disabled || writing.current) return false;
    const changes = projectMemberEdit(members, member, nextRole);
    if (!changes.length) return false;
    writing.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await onSubmit(teamId, changes);
      setEditingId(undefined);
      setRejoiningId(undefined);
      setNotice(sharingSuccess('save', language));
      return true;
    } catch (cause) {
      const { status, code } = cause as { status?: number; code?: string };
      if (status === 409) setConflict(true);
      if (code === 'PROJECT_INVITATION_REQUIRED') setError(t(language, 's26ProjectInvitationRequired'));
      else if (status === 403 || status === 404) setError(t(language, 'noProjectMemberManagementPermission'));
      else if (code === 'PROJECT_MEMBER_LIMIT') setError(t(language, 'projectMemberLimit'));
      else if (status !== 409) setError(t(language, requestFailureKey(cause)));
      return false;
    } finally { writing.current = false; setBusy(false); }
  }

  async function reload() {
    setBusy(true);
    setError('');
    try {
      const latest = await onReload();
      setSnapshot(memberSnapshot(latest.project, latest.team));
      setEditingId(undefined);
      setRejoiningId(undefined);
      setNotice('');
      setConflict(false);
    } catch {
      setError(t(language, 'projectMemberReloadFailed'));
    } finally { setBusy(false); }
  }

  const ownerIds = new Set([team.ownerUserId, project.ownerUserId].filter(Boolean));
  const ownerEmails = new Set([team.ownerEmail, project.ownerEmail].filter(Boolean).map(value => value!.trim().toLowerCase()));
  const currentId = getRegisteredAccountId();
  const isOwner = (member: DisplayMember) => ownerIds.has(member.userId ?? undefined) || ownerEmails.has(member.email.toLowerCase());
  const locked = (member: DisplayMember) => !member.userId || isOwner(member) || member.userId === currentId ||
    ['擁有者', '管理員', 'owner', 'admin'].includes(member.rawRole ?? '');
  const assignedEmails = new Set(members.map(member => member.email.trim().toLowerCase()));
  const inheritedMembers: DisplayMember[] = [...memberByEmail.entries()]
    .filter(([key, member]) => (!assignedEmails.has(key) || ownerIds.has(member.userId)) &&
      (project.privacy === 'Public' || ownerIds.has(member.userId)))
    .map(([, member]) => ({
      email: member.email, userId: member.userId ?? null, name: member.name,
      role: member.role === '檢視者' ? '檢視者' : '編輯者',
      source: 'team', membershipVersion: member.membershipVersion ?? null,
      inherited: true, rawRole: member.rawRole,
    }));
  const displayedMembers: DisplayMember[] = [
    ...members.filter(member => member.role !== 'blocked' && !isOwner(member)).map(member => ({ ...member, inherited: false })),
    ...inheritedMembers,
  ].sort((a, b) => a.email.localeCompare(b.email));
  const pendingInvitations = usePendingTeamInvitations(invitations);
  const pendingEmails = new Set(pendingInvitations.map(item => item.email.trim().toLowerCase()));
  const removedMembers = removedProjectMembers(snapshot, pendingEmails).filter(member => !isOwner(member));
  useEffect(() => {
    if (tab === 'removed' && !removedMembers.length) {
      setTab('members');
      setQuery('');
    }
  }, [tab, removedMembers.length]);
  const knownTeamMember = memberByEmail.has(email.trim().toLowerCase());
  const recipientIssue = projectRecipientIssue(email, project, team, snapshot, currentId, rejoiningId, pendingEmails);
  const alreadyInvited = recipientIssue === 's26ProjectInvitationPending';
  const needsCheck = showInvite && !knownTeamMember && !recipientIssue;
  const check = useInvitationCheck('projects', project.id, needsCheck ? email : '');
  const matches = (member: { email: string; name?: string }) => `${member.name ?? ''} ${member.email}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  // Keep the original role and membership version while a decision is open.
  // A later write must conflict with a concurrent change, not overwrite it.
  const keepDraft = Boolean(busy || editingId || conflict || confirmation || rejoiningId);
  useEffect(() => {
    if (keepDraft) return;
    setSnapshot(memberSnapshot(project, team));
  }, [project, team, keepDraft]);

  function finishInvite(next: Tab) {
    setEmail('');
    setRole('檢視者');
    setDuration('7d');
    setRejoiningId(undefined);
    setQuery('');
    setShowInvite(false);
    setTab(next);
  }

  function startRejoin(member: ManagedMember) {
    setEmail(member.email);
    setRejoiningId(member.userId ?? undefined);
    setRole('檢視者');
    setDuration('7d');
    setShowInvite(true);
    setQuery('');
    setTab('members');
    setError('');
    setNotice('');
  }

  async function addOrInvite() {
    if (disabled || writing.current || alreadyInvited) return;
    setNotice('');
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { setError(t(language, 'validEmailRequired')); return; }
    if (recipientIssue) { setError(t(language, recipientIssue)); return; }
    if (needsCheck && !check.ready) return;
    const teamMember = memberByEmail.get(address);
    if (teamMember) {
      if (!teamMember.userId) { setError(t(language, 'projectMemberReloadFailed')); return; }
      const saved = await saveMember({ email: address, name: teamMember.name, userId: teamMember.userId,
        membershipVersion: teamMember.membershipVersion ?? null, role, source: 'team' }, role);
      if (saved) finishInvite('members');
      return;
    }
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      await mutateProject(`/api/projects/${encodeURIComponent(project.id)}/invitations`, 'POST', { email: address, role, duration });
      await refreshInvitations();
      finishInvite('invitations');
      setNotice(t(language, 's26ProjectInvitationSent'));
    } catch (cause) {
      const { status, code } = cause as { status?: number; code?: string };
      if (code === 'PROJECT_INVITATION_UNREGISTERED' || code === 'PROJECT_MEMBER_UNREGISTERED') setError(t(language, 'memberEmailUnregistered'));
      else if (status === 409) setError(t(language, 's26ProjectInvitationPending'));
      else if (status === 403) setError(t(language, 'noProjectMemberManagementPermission'));
      else setError(t(language, 'saveFailedRetry'));
    } finally { writing.current = false; setBusy(false); }
  }

  async function changeInvitation(invitation: ProjectInvitation, next?: ProjectMemberRole) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const url = `/api/projects/${encodeURIComponent(project.id)}/invitations/${encodeURIComponent(invitation.id)}`;
      if (next) await mutateProject(url, 'PATCH', { role: next, expectedRole: invitation.role });
      else await mutateProject(url, 'DELETE');
      setNotice(t(language, next ? 's26InviteSaved' : 's26ProjectInvitationRevoked'));
      return true;
    } catch (error) {
      const status = (error as { status?: number }).status;
      setError(t(language, status === 409 ? 's26NewerInvitation' : requestFailureKey(error, true)));
      return false;
    } finally {
      await refreshInvitations();
      setBusy(false);
    }
  }

  function roleText(member: DisplayMember) {
    if (isOwner(member)) return t(language, project.ownerUserId && member.userId !== project.ownerUserId ? 'roleEditor' : 'roleOwner');
    if (['管理員', 'admin'].includes(member.rawRole ?? '')) return t(language, 'roleAdmin');
    return t(language, member.role === '檢視者' ? 'roleViewer' : 'roleEditor');
  }
  function sourceText(member: DisplayMember) {
    if (isOwner(member)) return project.ownerUserId && member.userId !== project.ownerUserId ? t(language, 's26TeamOwner') : '—';
    return t(language, member.inherited ? 'inheritedFromTeam' : 's26Individual');
  }

  const visible = displayedMembers.filter(matches);
  const groups = [
    { kind: 'team', rows: visible.filter(m => m.source === 'team') },
    { kind: 'outside', rows: visible.filter(m => m.source === 'external') },
  ] as const;
  return <div className="project-member-page-form">
    <div className="s26-intro">
      <p className="notice">{t(language, project.privacy === 'Private' ? 'privateProjectMemberNotice' : 's26ProjectInheritanceNotice')}</p>
      <button type="button" data-s26-invite className="primary-button" disabled={busy || (disabled && !showInvite)} aria-expanded={showInvite}
        onClick={() => { setShowInvite(!showInvite); setRejoiningId(undefined); setError(''); setNotice(''); }}>{t(language, showInvite ? 'cancel' : 'inviteMember')}</button>
    </div>
    {showInvite && <section className="project-member-add" aria-label={t(language, 'addProjectMember')}>
      <p className="notice">{t(language, 's26ProjectInviteNotice')}</p>
      <div className="team-toolbar">
        <label className="project-member-email">{t(language, 's26EmailLabel')}<input className="field-control" disabled={disabled} type="email" value={email} maxLength={254} placeholder="name@example.com"
          onChange={event => { setEmail(event.target.value); setRejoiningId(undefined); setError(''); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void addOrInvite(); } }} /></label>
        <label>{t(language, 's26Role')}<select className="field-control" disabled={disabled} value={role} onChange={event => setRole(event.target.value as ProjectMemberRole)}><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select></label>
        <label>{t(language, 'invitationDuration')}<select className="field-control" disabled={disabled || knownTeamMember} value={duration} onChange={event => setDuration(event.target.value)}>
          {[['24h','duration24h'],['3d','duration3d'],['7d','duration7d'],['30d','duration30d'],['forever','neverExpires']].map(([value,key]) => <option key={value} value={value}>{t(language, key as 'duration24h'|'duration3d'|'duration7d'|'duration30d'|'neverExpires')}</option>)}
        </select></label>
        <button type="button" className="team-secondary" disabled={disabled || !email.trim() || alreadyInvited || (needsCheck && !check.ready)} onClick={() => void addOrInvite()}>{t(language, knownTeamMember ? 'addMember' : 'sendInvitation')}</button>
      </div>
      {alreadyInvited ? <p role="status">{t(language, 's26ProjectInvitationPending')}</p> : check.feedback}
    </section>}
    <div className="s26-toolbar">
    <div className="s26-member-tabs" role="tablist" aria-label={t(language, 'projectMemberManagement')}>
      <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => {setQuery('');setTab('members');}}>{t(language, 's26MemberTab')} · {displayedMembers.length}</button>
      <button type="button" role="tab" aria-selected={tab === 'invitations'} onClick={() => {setQuery('');setTab('invitations');}}>{t(language, 'pendingInvitations')} · {pendingInvitations.length}</button>
    </div>
    <input className="field-control s26-member-search" type="search" value={query}
      aria-label={t(language, 's26SearchMembers')} placeholder={t(language, 's26SearchMembers')}
      onChange={event => setQuery(event.target.value)} />
    </div>
    {tab === 'members' && <section className="project-member-manager" aria-label={t(language, 'projectMemberList')}>
      {groups.map(group => <MemberGroup key={group.kind} kind={group.kind} count={group.rows.length} query={query}>
      <ul className="project-member-list s26-member-list">{group.rows.map(member => <li key={member.userId ?? member.email}>
        <UserAvatar className="team-avatar" kind="member" identity={member.userId || member.email} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{member.name || member.email}</strong><small>{member.email}</small></span>
        {editingId === member.userId && !locked(member) ? <div className="s26-member-edit">
          <select className="field-control" disabled={disabled} value={editingRole} aria-label={t(language, 'projectPermissionForEmail', { email: member.email })}
            onChange={event => setEditingRole(event.target.value as ProjectMemberRole | 'inherit')}>
            {member.source === 'team' && project.privacy !== 'Private' && <option value="inherit">{t(language, 's26RestoreTeamRole')}</option>}
            <option value="編輯者">{t(language, 'roleEditor')}</option><option value="檢視者">{t(language, 'roleViewer')}</option>
          </select>
          <button type="button" className="team-secondary" disabled={disabled || editingRole === (member.inherited ? 'inherit' : member.role)}
            onClick={() => void saveMember(member, editingRole)}>{t(language, 'save')}</button>
          <button type="button" className="team-secondary" disabled={busy} onClick={() => setEditingId(undefined)}>{t(language, 'cancel')}</button>
        </div> : <span className="s26-member-role">{roleText(member)}</span>}
        <span className="s26-role-source">{sourceText(member)}</span>
        {!locked(member) && editingId !== member.userId && <MemberActionMenu label={t(language, 'teamMoreOptions', { name: member.name || member.email })} disabled={disabled} actions={[
          { label: t(language, 's26EditPermission'), onSelect: () => { setEditingId(member.userId!); setEditingRole(member.inherited ? 'inherit' : member.role === '檢視者' ? '檢視者' : '編輯者'); } },
          { label: t(language, 's26RemoveMember'), danger: true, onSelect: () => confirm({
            title: t(language, 's26RemoveMember'), detail: `${project.name} · ${member.email} — ${t(language, 's26ProjectRemovalWarning')}`,
            label: t(language, 's26RemoveMember'), execute: () => void saveMember(member, 'blocked'),
          }) },
        ]} />}
      </li>)}</ul>
      </MemberGroup>)}
      {!visible.length && <p className="notice">{t(language, query.trim() ? 's26NoMatches' : 'noDedicatedProjectMembers')}</p>}
      <RemovedMembersLink count={removedMembers.length} scope="project" onOpen={() => {setQuery('');setTab('removed');}} />
    </section>}
    {tab === 'invitations' && <section className="project-member-manager" aria-label={t(language, 'pendingInvitations')}>
      {pendingInvitations.filter(matches).length ? <ul className="project-member-list s26-member-list">{pendingInvitations.filter(matches).map(invitation => <li key={invitation.id}>
        <UserAvatar className="team-avatar" kind="member" identity={invitation.email} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{invitation.email}</strong><small>{invitation.expiresAt ? `${t(language, 'expiresAt')} ${new Date(invitation.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW')}` : t(language, 'neverExpires')}</small></span>
        <InvitationActions key={invitation.role} email={invitation.email} role={invitation.role} disabled={disabled || invitationsFailed}
          onSave={next => changeInvitation(invitation, next)}
          onRevoke={() => confirm({
            title: t(language, 'revokeInvitation'), detail: `${project.name} · ${invitation.email}`,
            label: t(language, 'revoke'), execute: () => void changeInvitation(invitation),
          })} />
      </li>)}</ul> : <p className="notice">{t(language, query.trim() ? 's26NoMatches' : 'noPendingInvitations')}</p>}
      {invitationsFailed && <p role="alert">{t(language, 's26ProjectInvitationsLoadFailed')} <button type="button" className="team-secondary" onClick={() => void refreshInvitations()}>{t(language, 'retry')}</button></p>}
    </section>}
    {tab === 'removed' && <section className="project-member-manager" aria-label={t(language, 's26RemovedMembers')}>
      <h3>{t(language, 's26RemovedMembers')} · {removedMembers.length}</h3>
      {removedMembers.filter(matches).length ? <ul className="project-member-list s26-member-list">{removedMembers.filter(matches).map(member => <li key={member.userId ?? member.email}>
        <UserAvatar className="team-avatar" kind="member" identity={member.userId || member.email} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{member.name || member.email}</strong><small>{member.email}</small><small>{t(language, 's26RemovedFromProject')}</small></span>
        <span className="s26-member-role">{t(language, 's26RemovedMembers')}</span>
        <MemberActionMenu label={t(language, 'teamMoreOptions', { name: member.name || member.email })} disabled={disabled} actions={project.privacy === 'Private'
            ? [{ label: t(language, 'addMember'), onSelect: () => startRejoin(member) }]
            : [{ label: t(language, 's26RestoreTeamRole'), onSelect: () => confirm({
              title: t(language, 's26RestoreMember'),
              detail: `${project.name} · ${member.email} — ${t(language, 's26RestoreProjectHint')}`,
              label: t(language, 's26RestoreMember'),
              execute: async () => { if (await saveMember(member, 'inherit')) { setQuery(''); setTab('members'); } },
            }) }]} />
      </li>)}</ul> : <p className="notice">{t(language, 's26NoRemovedMembers')}</p>}
    </section>}
      {confirmation}{error && <p role="alert">{error}</p>}{notice && !refreshFailed && <p role="status">{notice}</p>}
      {refreshFailed && !conflict && <p role="alert">
        {t(language, notice ? 'teamChangesSavedRefreshFailed' : 'teamDataRefreshFailed')}{' '}
        <button type="button" className="team-secondary" disabled={busy} onClick={() => void reload()}>{t(language, 'retry')}</button>
      </p>}
      {conflict && <div className="team-toolbar project-member-conflict">
        <span role="alert">{t(language, 'projectMemberConflict')}</span>
        <button type="button" className="team-secondary" disabled={busy} onClick={() => confirm({
          title: t(language, 'reloadProjectMembers'), detail: t(language, 'discardProjectMemberChanges'),
          label: t(language, 'reloadProjectMembers'), execute: () => void reload(),
        })}>{t(language, 'reloadProjectMembers')}</button>
      </div>}
  </div>;
}
