import { useCallback, useEffect, useRef, useState } from 'react';
import { usePendingTeamInvitations } from './useTeamData';
import { useConfirmAction } from '../../components/ui/ConfirmAction';
import UserAvatar from '../../components/ui/UserAvatar';
import { getRegisteredAccountId } from '../profile/api/registrationApi';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import MemberActionMenu from './MemberActionMenu';
import { memberSnapshot, projectMemberChanges, type ManagedMember, type ProjectMemberChange } from './projectMemberChanges';
import { getProjectInvitations, mutateProject, type Project, type ProjectInvitation, type ProjectMemberRole, type Team } from './teamStore';

type DisplayMember = ManagedMember & { inherited?: boolean; rawRole?: string };
type Tab = 'members' | 'invitations' | 'removed';

export default function ProjectMembersEditor({ project, team, onSubmit, onReload }: {
  project: Project;
  team: Team;
  onSubmit: (teamId: string, changes: ProjectMemberChange[]) => Promise<void>;
  onReload: () => Promise<{ project: Project; team: Team }>;
}) {
  const { language } = usePreferences();
  const { confirm, confirmation } = useConfirmAction();
  const [snapshot, setSnapshot] = useState(() => memberSnapshot(project, team));
  const { teamId, initial, roster: memberByEmail } = snapshot;
  const [members, setMembers] = useState<ManagedMember[]>(initial);
  const [invitations, setInvitations] = useState<ProjectInvitation[]>([]);
  const [invitationsFailed, setInvitationsFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('members');
  const [query, setQuery] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ProjectMemberRole>('檢視者');
  const [duration, setDuration] = useState('7d');
  const [editingId, setEditingId] = useState<string>();
  const [editingRole, setEditingRole] = useState<ProjectMemberRole | 'inherit'>('檢視者');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);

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

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(teamId, projectMemberChanges(initial, members));
    } catch (cause) {
      const { status, code } = cause as { status?: number; code?: string };
      if (status === 409) setConflict(true);
      if (code === 'PROJECT_INVITATION_REQUIRED') setError(t(language, 's26ProjectInvitationRequired'));
      else if (status === 403 || status === 404) setError(t(language, 'noProjectMemberManagementPermission'));
      else if (code === 'PROJECT_MEMBER_LIMIT') setError(t(language, 'projectMemberLimit'));
      else if (status !== 409) setError(t(language, 'saveFailedRetry'));
    } finally { setBusy(false); }
  }

  async function reload() {
    setBusy(true);
    setError('');
    try {
      const latest = await onReload();
      const next = memberSnapshot(latest.project, latest.team);
      setSnapshot(next);
      setMembers(next.initial);
      setConflict(false);
      await refreshInvitations();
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
  const assignedEmails = new Set(members.filter(member => member.role !== 'inherit').map(member => member.email.trim().toLowerCase()));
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
    ...members.filter(member => member.role !== 'blocked' && member.role !== 'inherit' && !isOwner(member)).map(member => ({ ...member, inherited: false })),
    ...inheritedMembers,
  ].sort((a, b) => a.email.localeCompare(b.email));
  const removedMembers = members.filter(member => member.role === 'blocked' && !isOwner(member));
  const pendingInvitations = usePendingTeamInvitations(invitations);
  const knownTeamMember = memberByEmail.has(email.trim().toLowerCase());
  const matches = (member: { email: string; name?: string }) => `${member.name ?? ''} ${member.email}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const changes = projectMemberChanges(initial, members);
  // Metadata refreshes must not overwrite an open editor or unsaved changes.
  const keepDraft = Boolean(changes.length || busy || editingId || conflict || confirmation);
  useEffect(() => {
    if (keepDraft) return;
    const next = memberSnapshot(project, team);
    setSnapshot(next);
    setMembers(next.initial);
  }, [project, team, keepDraft]);

  function updateMember(member: DisplayMember, nextRole: ManagedMember['role']) {
    setMembers(current => {
      const index = current.findIndex(item => item.userId && item.userId === member.userId);
      if (index >= 0) return current.map((item, at) => at === index ? { ...item, role: nextRole } : item);
      if (nextRole === 'inherit') return current;
      return [...current, { email: member.email, role: nextRole, name: member.name,
        userId: member.userId, membershipVersion: member.membershipVersion, source: member.source }];
    });
    setError('');
    setNotice('');
  }

  async function addOrInvite() {
    if (busy) return;
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { setError(t(language, 'validEmailRequired')); return; }
    const existing = members.find(member => member.email.toLowerCase() === address);
    if (existing && existing.role !== 'blocked' && existing.role !== 'inherit') { setError(t(language, 'memberAlreadyInProject')); return; }
    const teamMember = memberByEmail.get(address);
    if (teamMember) {
      if (!teamMember.userId) { setError(t(language, 'projectMemberReloadFailed')); return; }
      if (ownerIds.has(teamMember.userId) || teamMember.userId === currentId) { setError(t(language, 'memberAlreadyInProject')); return; }
      updateMember({ email: address, name: teamMember.name, userId: teamMember.userId,
        membershipVersion: teamMember.membershipVersion ?? null, role, source: 'team' }, role);
      setEmail('');
      setTab('members');
      return;
    }
    if (pendingInvitations.some(item => item.email.toLowerCase() === address)) { setError(t(language, 's26ProjectInvitationPending')); return; }
    setBusy(true);
    setError('');
    try {
      await mutateProject(`/api/projects/${encodeURIComponent(project.id)}/invitations`, 'POST', { email: address, role, duration });
      await refreshInvitations();
      setEmail('');
      setTab('invitations');
      setNotice(t(language, 's26ProjectInvitationSent'));
    } catch (cause) {
      const { status, code } = cause as { status?: number; code?: string };
      if (code === 'PROJECT_INVITATION_UNREGISTERED' || code === 'PROJECT_MEMBER_UNREGISTERED') setError(t(language, 'memberEmailUnregistered'));
      else if (status === 409) setError(t(language, 's26ProjectInvitationPending'));
      else if (status === 403) setError(t(language, 'noProjectMemberManagementPermission'));
      else setError(t(language, 'saveFailedRetry'));
    } finally { setBusy(false); }
  }

  async function revoke(invitation: ProjectInvitation) {
    setBusy(true);
    setError('');
    try {
      await mutateProject(`/api/projects/${encodeURIComponent(project.id)}/invitations/${encodeURIComponent(invitation.id)}`, 'DELETE');
      await refreshInvitations();
      setNotice(t(language, 's26ProjectInvitationRevoked'));
    } catch {
      setError(t(language, 'saveFailedRetry'));
    } finally { setBusy(false); }
  }

  function roleText(member: DisplayMember) {
    if (isOwner(member)) return t(language, project.ownerUserId && member.userId !== project.ownerUserId ? 'roleEditor' : 'roleOwner');
    if (['管理員', 'admin'].includes(member.rawRole ?? '')) return t(language, 'roleAdmin');
    return t(language, member.role === '檢視者' ? 'roleViewer' : 'roleEditor');
  }
  function sourceText(member: DisplayMember) {
    if (isOwner(member)) return t(language, project.ownerUserId && member.userId !== project.ownerUserId ? 's26TeamOwner' : 'projectOwner');
    if (member.inherited) return t(language, 'inheritedFromTeam');
    return t(language, member.source === 'external' ? 's26ProjectInvitedSource' : 's26ProjectOverrideSource');
  }

  return <div className="project-member-page-form">
    <p className="notice">{t(language, project.privacy === 'Private' ? 'privateProjectMemberNotice' : 's26ProjectInheritanceNotice')}</p>
    <div className="s26-member-tabs" role="tablist" aria-label={t(language, 'projectMemberManagement')}>
      <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => setTab('members')}>{t(language, 'currentProjectMembersCount', { count: displayedMembers.length })}</button>
      <button type="button" role="tab" aria-selected={tab === 'invitations'} onClick={() => setTab('invitations')}>{t(language, 'pendingInvitations')} · {pendingInvitations.length}</button>
      <button type="button" role="tab" aria-selected={tab === 'removed'} onClick={() => setTab('removed')}>{t(language, 's26RemovedMembers')} · {removedMembers.length}</button>
    </div>
    <input className="field-control s26-member-search" type="search" value={query}
      aria-label={t(language, 's26SearchMembers')} placeholder={t(language, 's26SearchMembers')}
      onChange={event => setQuery(event.target.value)} />
    {tab === 'members' && <section className="project-member-manager" aria-label={t(language, 'projectMemberList')}>
      {displayedMembers.filter(matches).length ? <ul className="project-member-list s26-member-list">{displayedMembers.filter(matches).map(member => <li key={member.userId ?? member.email}>
        <UserAvatar className="team-avatar" kind="member" identity={member.userId || member.email} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{member.name || member.email}</strong><small>{member.email}</small><small>{sourceText(member)}</small></span>
        {editingId === member.userId && !locked(member) ? <div className="s26-member-edit">
          <select className="field-control" disabled={busy} value={editingRole} aria-label={t(language, 'projectPermissionForEmail', { email: member.email })}
            onChange={event => setEditingRole(event.target.value as ProjectMemberRole | 'inherit')}>
            {member.source === 'team' && project.privacy !== 'Private' && <option value="inherit">{t(language, 's26RestoreTeamRole')}</option>}
            <option value="編輯者">{t(language, 'roleEditor')}</option><option value="檢視者">{t(language, 'roleViewer')}</option>
          </select>
          <button type="button" className="team-secondary" disabled={busy} onClick={() => { updateMember(member, editingRole); setEditingId(undefined); }}>{t(language, 'save')}</button>
          <button type="button" className="team-secondary" onClick={() => setEditingId(undefined)}>{t(language, 'cancel')}</button>
        </div> : <span className="s26-member-role">{roleText(member)}</span>}
        {!locked(member) && <MemberActionMenu label={t(language, 'teamMoreOptions', { name: member.name || member.email })} disabled={busy} actions={[
          { label: t(language, 's26EditPermission'), onSelect: () => { setEditingId(member.userId!); setEditingRole(member.role === '檢視者' ? '檢視者' : '編輯者'); } },
          { label: t(language, 'remove'), danger: true, onSelect: () => confirm({
            title: t(language, 'remove'), detail: `${project.name} · ${member.email} — ${t(language, 's26ProjectRemovalWarning')}`,
            label: t(language, 'remove'), execute: () => updateMember(member, 'blocked'),
          }) },
        ]} />}
      </li>)}</ul> : <p className="notice">{t(language, 'noDedicatedProjectMembers')}</p>}
    </section>}
    {tab === 'invitations' && <section className="project-member-manager" aria-label={t(language, 'pendingInvitations')}>
      {pendingInvitations.filter(matches).length ? <ul className="project-member-list s26-member-list">{pendingInvitations.filter(matches).map(invitation => <li key={invitation.id}>
        <UserAvatar className="team-avatar" kind="member" identity={invitation.email} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{invitation.email}</strong><small>{invitation.expiresAt ? `${t(language, 'expiresAt')} ${new Date(invitation.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW')}` : t(language, 'neverExpires')}</small></span>
        <span className="s26-member-role">{t(language, invitation.role === '編輯者' ? 'roleEditor' : 'roleViewer')}</span>
        <MemberActionMenu label={t(language, 'teamMoreOptions', { name: invitation.email })} disabled={busy || invitationsFailed}
          actions={[{ label: t(language, 'revokeInvitation'), danger: true, onSelect: () => confirm({
            title: t(language, 'revokeInvitation'), detail: `${project.name} · ${invitation.email}`,
            label: t(language, 'revoke'), execute: () => void revoke(invitation),
          }) }]} />
      </li>)}</ul> : <p className="notice">{t(language, 'noPendingInvitations')}</p>}
      {invitationsFailed && <p role="alert">{t(language, 's26ProjectInvitationsLoadFailed')} <button type="button" className="team-secondary" onClick={() => void refreshInvitations()}>{t(language, 'retry')}</button></p>}
    </section>}
    {tab === 'removed' && <section className="project-member-manager" aria-label={t(language, 's26RemovedMembers')}>
      {removedMembers.filter(matches).length ? <ul className="project-member-list s26-member-list">{removedMembers.filter(matches).map(member => <li key={member.userId ?? member.email}>
        <UserAvatar className="team-avatar" kind="member" identity={member.userId || member.email} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{member.name || member.email}</strong><small>{member.email}</small><small>{t(language, 's26RemovedFromProject')}</small></span>
        <span className="s26-member-role">{t(language, 's26RemovedMembers')}</span>
        <MemberActionMenu label={t(language, 'teamMoreOptions', { name: member.name || member.email })} disabled={busy} actions={member.source === 'team' && memberByEmail.has(member.email.toLowerCase())
          ? project.privacy === 'Private'
            ? [{ label: t(language, 'addMember'), onSelect: () => { setEmail(member.email); setTab('members'); } }]
            : [{ label: t(language, 's26RestoreTeamRole'), onSelect: () => updateMember(member, 'inherit') }]
          : [{ label: t(language, 's26Reinvite'), onSelect: () => { setEmail(member.email); setTab('members'); } }]} />
      </li>)}</ul> : <p className="notice">{t(language, 's26NoRemovedMembers')}</p>}
    </section>}
    <section className="project-member-add" aria-label={t(language, 'addProjectMember')}>
      <h3>{t(language, 'inviteMember')}</h3>
      <p className="notice">{t(language, 's26ProjectInviteNotice')}</p>
      <div className="team-toolbar">
        <label className="project-member-email">{t(language, 'memberEmail')}<input className="field-control" disabled={busy} type="email" value={email} maxLength={254} placeholder="name@example.com"
          onChange={event => { setEmail(event.target.value); setError(''); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void addOrInvite(); } }} /></label>
        <label>{t(language, 'projectPermission')}<select className="field-control" disabled={busy} value={role} onChange={event => setRole(event.target.value as ProjectMemberRole)}><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select></label>
        <label>{t(language, 'invitationDuration')}<select className="field-control" disabled={busy || knownTeamMember} value={duration} onChange={event => setDuration(event.target.value)}>
          {[['24h','duration24h'],['3d','duration3d'],['7d','duration7d'],['30d','duration30d'],['forever','neverExpires']].map(([value,key]) => <option key={value} value={value}>{t(language, key as 'duration24h'|'duration3d'|'duration7d'|'duration30d'|'neverExpires')}</option>)}
        </select></label>
        <button type="button" className="team-secondary" disabled={busy || !email.trim()} onClick={() => void addOrInvite()}>{t(language, knownTeamMember ? 'addMember' : 'sendInvitation')}</button>
      </div>
      {confirmation}{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      {conflict && <div className="team-toolbar project-member-conflict">
        <span role="alert">{t(language, 'projectMemberConflict')}</span>
        <button type="button" className="team-secondary" disabled={busy} onClick={() => confirm({
          title: t(language, 'reloadProjectMembers'), detail: t(language, 'discardProjectMemberChanges'),
          label: t(language, 'reloadProjectMembers'), execute: () => void reload(),
        })}>{t(language, 'reloadProjectMembers')}</button>
      </div>}
    </section>
    <button type="button" className="primary-button" disabled={busy || !changes.length} onClick={() => void save()}>{busy ? t(language, 'saving') : t(language, 'saveChanges')}</button>
  </div>;
}
