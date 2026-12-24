import { useConfirmAction } from '../../components/ui/ConfirmAction';
import { useMemo, useState } from 'react';
import type { Project, ProjectMemberRole, Team } from './teamStore';
import UserAvatar from '../../components/ui/UserAvatar';
import { getRegisteredAccountDetails, getRegisteredAccountId } from '../profile/api/registrationApi';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';

type ManagedMember = { email: string; name?: string; role: ProjectMemberRole; source: 'team' | 'external' };

function getMembers(project: Project, team?: Team): ManagedMember[] {
  const members = new Map<string, ManagedMember>();
  for (const email of project.authorizedMemberEmails ?? []) {
    const normalized = email.trim().toLowerCase();
    const known = team?.members.find(member => member.email.trim().toLowerCase() === normalized);
    members.set(normalized, { email, name: known?.name, role: project.authorizedMemberRoles?.[email] ?? project.authorizedMemberRoles?.[normalized] ?? '檢視者', source: 'team' });
  }
  for (const member of (team?.members ?? []).filter(item => item.projectId === project.id)) {
    const normalized = member.email.trim().toLowerCase();
    if (!members.has(normalized)) members.set(normalized, { email: member.email, name: member.name, role: member.role === '編輯者' ? '編輯者' : '檢視者', source: 'team' });
  }
  for (const member of project.externalMembers ?? []) {
    const normalized = member.email.trim().toLowerCase();
    if (!members.has(normalized)) members.set(normalized, { ...member, role: member.role, source: 'external' });
  }
  return [...members.values()].sort((a, b) => a.email.localeCompare(b.email));
}

export default function ProjectMembersEditor({ project, team, onSubmit }: {
  project: Project;
  team?: Team;
  onSubmit: (members: ManagedMember[]) => void | Promise<void>;
}) {
  const { language } = usePreferences();
  const {confirm,confirmation}=useConfirmAction();
  const initialMembers = useMemo(() => getMembers(project, team), [project, team]);
  const [members, setMembers] = useState<ManagedMember[]>(initialMembers);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ProjectMemberRole>('檢視者');
  const [error, setError] = useState('');
  const [busy,setBusy]=useState(false);
  async function save(){if(busy)return;setBusy(true);setError('');try{await onSubmit(members);}catch(e){setError(e instanceof Error?e.message:t(language, 'saveFailed'));}finally{setBusy(false);}}
  const memberByEmail = new Map((team?.members ?? []).map(member => [member.email.trim().toLowerCase(), member]));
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
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) { setError(t(language, 'validEmailRequired')); return; }
    if (members.some(member => member.email.trim().toLowerCase() === normalized)) { setError(t(language, 'memberAlreadyInProject')); return; }
    const teamMember = memberByEmail.get(normalized);
    const source: ManagedMember['source'] = teamMember ? 'team' : 'external';
    setMembers(current => [...current, { email: normalized, name: teamMember?.name, role, source }].sort((a, b) => a.email.localeCompare(b.email)));
    setEmail(''); setError('');
  }

  return <div className="project-member-page-form">
    <p className="notice">{t(language, 'projectMemberPermissionNotice')}</p>
    <section className="project-member-manager" aria-label={t(language, 'projectMemberList')}>
      <h3>{t(language, 'currentProjectMembersCount', { count: displayedMembers.length })}</h3>
      {displayedMembers.length ? <ul className="project-member-list">{displayedMembers.map(member => <li key={member.email}>
        <UserAvatar className="team-avatar" kind="member"
          identity={team?.members.find(item => item.email.toLowerCase() === member.email.toLowerCase())?.userId
            || (getRegisteredAccountDetails()?.email?.toLowerCase() === member.email.toLowerCase() ? getRegisteredAccountId() : null)
            || member.email.toLowerCase()} width={36} height={36} alt="" />
        <span className="project-member-identity"><strong>{member.name || member.email}</strong><small>{member.email}</small></span>
        {member.source === 'inherited' ? <span>{t(language, member.role === '擁有者' ? 'roleOwner' : member.role === '管理員' ? 'roleAdmin' : member.role === '編輯者' ? 'roleEditor' : 'roleViewer')}{member.userId === project.ownerUserId ? ` · ${t(language, 'projectOwner')}` : ` · ${t(language, 'inheritedFromTeam')}`}</span> : <>
          <select className="field-control" aria-label={t(language, 'projectPermissionForEmail', { email: member.email })} value={member.role} onChange={event => {
            setMembers(current => current.map(item => item.email === member.email ? { ...item, role: event.target.value as ProjectMemberRole } : item));
          }}><option value="編輯者">{t(language, 'roleEditor')}</option><option value="檢視者">{t(language, 'roleViewer')}</option></select>
          <button type="button" className="icon-control" aria-label={t(language, 'removeProjectMemberEmail', { email: member.email })} onClick={() => {
            confirm({title:t(language,'remove'),detail:project.name+' · '+member.email,label:t(language,'remove'),execute:()=>setMembers(current => current.filter(item => item.email !== member.email))});
          }}>×</button>
        </>}
      </li>)}</ul> : <p className="notice">{t(language, 'noDedicatedProjectMembers')}</p>}
    </section>
    <section className="project-member-add" aria-label={t(language, 'addProjectMember')}>
      <h3>{t(language, 'addMember')}</h3>
      <div className="team-toolbar">
        <label className="project-member-email">{t(language, 'memberEmail')}<input className="field-control" type="email" value={email} maxLength={254} placeholder="name@example.com" onChange={event => { setEmail(event.target.value); setError(''); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addMember(); } }} /></label>
        <label>{t(language, 'projectPermission')}<select className="field-control" value={role} onChange={event => setRole(event.target.value as ProjectMemberRole)}><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select></label>
        <button type="button" className="team-secondary" onClick={addMember}>{t(language, 'addMember')}</button>
      </div>
      {confirmation}{error && <p role="alert">{error}</p>}
    </section>
    <button type="button" className="primary-button" disabled={busy} onClick={()=>void save()}>{busy?t(language, 'saving'):t(language, 'saveChanges')}</button>
  </div>;
}

export type { ManagedMember };
