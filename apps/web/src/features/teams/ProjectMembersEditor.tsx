import { useConfirmAction } from '../../components/ui/ConfirmAction';
import { useState } from 'react';
import { memberSnapshot, projectMemberChanges, type ManagedMember, type ProjectMemberChange } from './projectMemberChanges';
import type { Project, ProjectMemberRole, Team } from './teamStore';
import UserAvatar from '../../components/ui/UserAvatar';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';

export default function ProjectMembersEditor({ project, team, onSubmit, onReload }: {
  project: Project;
  team: Team;
  onSubmit: (teamId: string, changes: ProjectMemberChange[]) => Promise<void>;
  onReload: () => Promise<{ project: Project; team: Team }>;
}) {
  const { language } = usePreferences();
  const {confirm,confirmation}=useConfirmAction();
  // Keep both the explicit grants and the identities for new grants fixed
  // across focus/metadata refreshes. Only a confirmed reload replaces them.
  const [{ teamId, initial, roster: memberByEmail }, setSnapshot] = useState(() => memberSnapshot(project, team));
  const [members, setMembers] = useState<ManagedMember[]>(initial);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ProjectMemberRole>('檢視者');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(teamId, projectMemberChanges(initial, members));
    } catch (cause) {
      const { status, code } = cause as { status?: number; code?: string };
      if (status === 409) setConflict(true);
      else if (status === 403 || status === 404) setError(t(language, 'noProjectMemberManagementPermission'));
      else if (code === 'PROJECT_MEMBER_UNREGISTERED') setError(t(language, 'memberEmailUnregistered'));
      else if (code === 'PROJECT_MEMBER_LIMIT') setError(t(language, 'projectMemberLimit'));
      else setError(t(language, 'saveFailedRetry'));
    } finally { setBusy(false); }
  }

  async function reload() {
    setBusy(true);
    setError('');
    try {
      const latest = await onReload();
      const snapshot = memberSnapshot(latest.project, latest.team);
      setSnapshot(snapshot);
      setMembers(snapshot.initial);
      setConflict(false);
    } catch {
      setError(t(language, 'projectMemberReloadFailed'));
    } finally { setBusy(false); }
  }
  const assignedEmails = new Set(members.map(member => member.email.trim().toLowerCase()));
  const ownerIds = new Set([team?.ownerUserId, project.ownerUserId].filter(Boolean));
  const inheritedMembers = [...memberByEmail.entries()]
    .filter(([key, member]) => !assignedEmails.has(key) && (project.privacy === 'Public' || ownerIds.has(member.userId)))
    .map(([, member]) => ({
      ...member,
      role: ownerIds.has(member.userId) ? '擁有者' : ['管理員', 'admin'].includes(member.rawRole ?? '') ? '管理員' : member.role,
      source: 'inherited' as const,
    }));
  const displayedMembers = [...members, ...inheritedMembers].sort((a, b) => a.email.localeCompare(b.email));

  function addMember() {
    if (busy) return;
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) { setError(t(language, 'validEmailRequired')); return; }
    if (members.some(member => member.email.trim().toLowerCase() === normalized)) { setError(t(language, 'memberAlreadyInProject')); return; }
    const teamMember = memberByEmail.get(normalized);
    const original = initial.find(member => member.email.trim().toLowerCase() === normalized);
    const grant: ManagedMember = original ? { ...original, role } : {
      email: normalized, role, name: teamMember?.name, userId: teamMember?.userId ?? null,
      membershipVersion: teamMember?.membershipVersion ?? null, source: teamMember ? 'team' : 'external',
    };
    setMembers(current => [...current, grant].sort((a, b) => a.email.localeCompare(b.email)));
    setEmail(''); setError('');
  }

  return <div className="project-member-page-form">
    <p className="notice">{t(language, 'projectMemberPermissionNotice')}</p>
    <section className="project-member-manager" aria-label={t(language, 'projectMemberList')}>
      <h3>{t(language, 'currentProjectMembersCount', { count: displayedMembers.length })}</h3>
      {displayedMembers.length ? <ul className="project-member-list">{displayedMembers.map(member => <li key={member.email}>
        <UserAvatar className="team-avatar" kind="member"
          identity={member.userId || member.email.toLowerCase()} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{member.name || member.email}</strong><small>{member.email}</small></span>
        {member.source === 'inherited' ? <span>{t(language, member.role === '擁有者' ? 'roleOwner' : member.role === '管理員' ? 'roleAdmin' : member.role === '編輯者' ? 'roleEditor' : 'roleViewer')}{member.userId === project.ownerUserId ? ` · ${t(language, 'projectOwner')}` : ` · ${t(language, 'inheritedFromTeam')}`}</span> : <>
          <select className="field-control" disabled={busy} aria-label={t(language, 'projectPermissionForEmail', { email: member.email })} value={member.role} onChange={event => {
            setMembers(current => current.map(item => item.email === member.email ? { ...item, role: event.target.value as ProjectMemberRole } : item));
          }}><option value="編輯者">{t(language, 'roleEditor')}</option><option value="檢視者">{t(language, 'roleViewer')}</option></select>
          <button type="button" className="icon-control" disabled={busy} aria-label={t(language, 'removeProjectMemberEmail', { email: member.email })} onClick={() => {
            confirm({title:t(language,'remove'),detail:project.name+' · '+member.email,label:t(language,'remove'),execute:()=>setMembers(current => current.filter(item => item.email !== member.email))});
          }}>×</button>
        </>}
      </li>)}</ul> : <p className="notice">{t(language, 'noDedicatedProjectMembers')}</p>}
    </section>
    <section className="project-member-add" aria-label={t(language, 'addProjectMember')}>
      <h3>{t(language, 'addMember')}</h3>
      <div className="team-toolbar">
        <label className="project-member-email">{t(language, 'memberEmail')}<input className="field-control" disabled={busy} type="email" value={email} maxLength={254} placeholder="name@example.com" onChange={event => { setEmail(event.target.value); setError(''); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addMember(); } }} /></label>
        <label>{t(language, 'projectPermission')}<select className="field-control" disabled={busy} value={role} onChange={event => setRole(event.target.value as ProjectMemberRole)}><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select></label>
        <button type="button" className="team-secondary" disabled={busy} onClick={addMember}>{t(language, 'addMember')}</button>
      </div>
      {confirmation}{error && <p role="alert">{error}</p>}
      {conflict && <div className="team-toolbar project-member-conflict">
        <span role="alert">{t(language, 'projectMemberConflict')}</span>
        <button type="button" className="team-secondary" disabled={busy} onClick={() => confirm({
          title: t(language, 'reloadProjectMembers'), detail: t(language, 'discardProjectMemberChanges'),
          label: t(language, 'reloadProjectMembers'), execute: () => void reload(),
        })}>{t(language, 'reloadProjectMembers')}</button>
      </div>}
    </section>
    <button type="button" className="primary-button" disabled={busy} onClick={()=>void save()}>{busy?t(language, 'saving'):t(language, 'saveChanges')}</button>
  </div>;
}
