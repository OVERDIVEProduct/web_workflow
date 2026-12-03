import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { LayoutGrid, List, MoreHorizontal } from 'lucide-react';
import { ROUTES } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog, { MemberQueue } from '../features/teams/TeamDialog';
import ProjectEditDialog from '../features/teams/ProjectEditDialog';
import { makeTeamId, readTeamData, writeTeamData, type Project, type Team, type TeamPrivacy, type ProjectPrivacy, type ProjectPriority, type ExternalProjectMember, type ProjectMemberRole } from '../features/teams/teamStore';
import { accountNameKey, getRegisteredAccountDetails } from '../features/profile/api/registrationApi';

type Dialog = { kind: 'team' | 'project' } |
  { kind: 'renameTeam' | 'editTeam' | 'deleteTeam'; team: Team } |
  { kind: 'renameProject' | 'editProject' | 'deleteProject'; project: Project };
const titles = {
  team: '建立新團隊', project: '建立新專案', renameTeam: '更改團隊名稱', editTeam: '編輯團隊',
  deleteTeam: '刪除團隊', renameProject: '重新命名專案', editProject: '編輯專案', deleteProject: '刪除專案',
};

export default function TeamsPage() {
  const [data, setData] = useState(readTeamData);
  const [teamId, setTeamId] = useState('');
  const [owner, setOwner] = useState('');
  const [sort, setSort] = useState('newest');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const query = params.get('q')?.trim().toLowerCase() ?? '';
  const [list, setList] = useState(true);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [priority, setPriority] = useState<ProjectPriority>(null);
  const [emails, setEmails] = useState<string[]>([]);
  const [memberRoles, setMemberRoles] = useState<Record<string, ProjectMemberRole>>({});
  const [authorized, setAuthorized] = useState<string[]>([]);
  const [authorizedRoles, setAuthorizedRoles] = useState<Record<string, ProjectMemberRole>>({});
  const [externalMembers, setExternalMembers] = useState<ExternalProjectMember[]>([]);
  const [confirmPrivacy, setConfirmPrivacy] = useState<{ target: 'team' | 'project'; id: string; privacy: TeamPrivacy | ProjectPrivacy } | null>(null);
  const [menu, setMenu] = useState<string>();
  useEffect(() => {
    const projectId = params.get('project');
    const project = data.projects.find(item => item.id === projectId);
    if (project) {
      open({ kind: 'editProject', project });
      navigate(ROUTES.teams, { replace: true });
    }
  }, []);
  const owners = [...new Set(data.teams.map(team => team.owner))];
  const rows = data.teams.flatMap<{ team: Team; project?: Project }>(team => {
    const projects = data.projects.filter(project => project.teamId === team.id);
    return projects.length ? projects.map(project => ({ team, project })) : [{ team, project: undefined }];
  }).filter(({ team, project }) =>
    (!owner || team.owner === owner) &&
    (query ? [team.name, project?.name, project?.description].some(text => text?.toLowerCase().includes(query)) :
      !teamId || team.id === teamId)
  ).sort((a, b) => {
    const first = a.project ?? a.team;
    const second = b.project ?? b.team;
    switch (sort) {
      case 'oldest': return first.createdAt - second.createdAt;
      case 'az': return first.name.localeCompare(second.name, 'zh-Hant');
      case 'za': return second.name.localeCompare(first.name, 'zh-Hant');
      default: return second.createdAt - first.createdAt;
    }
  });

  function open(next: Dialog) {
    setMenu(undefined);
    setPriority(next.kind === 'editProject' ? next.project.priority ?? null : null);
    setEmails([]);
    setMemberRoles({});
    setAuthorized(next.kind === 'editProject' ? next.project.authorizedMemberEmails ?? [] : []);
    setAuthorizedRoles(next.kind === 'editProject'
      ? next.project.authorizedMemberRoles ?? Object.fromEntries((next.project.authorizedMemberEmails ?? []).map(email => [email, '檢視者']))
      : {});
    setExternalMembers(next.kind === 'editProject' ? next.project.externalMembers ?? [] : []);
    setDialog(next);
  }

  function update(form: FormData) {
    if (!dialog) return;
    const name = String(form.get('name') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    const projectTeamId = String(form.get('teamId') ?? '');
    const ownerEmail = String(form.get('ownerEmail') ?? '') || undefined;
    let next = data;
    if (!dialog.kind.startsWith('delete') && !name) throw new Error('請輸入名稱。');
    switch (dialog.kind) {
      case 'team':
        {
          const account = getRegisteredAccountDetails();
          const owner = account?.displayName || localStorage.getItem(accountNameKey)?.trim() || '訪客';
          const ownerEmail = account?.email?.trim().toLowerCase() || undefined;
          const ownerMember = ownerEmail ? [{ email: ownerEmail, name: owner, role: '擁有者' as const }] : [];
          const invitedMembers = emails
            .filter(email => email.trim().toLowerCase() !== ownerEmail)
            .map(email => ({ email, role: memberRoles[email] ?? '檢視者' as const }));
        next = { ...data, teams: [...data.teams, {
          id: makeTeamId(), name, owner, ownerEmail,
          createdAt: Date.now(), privacy: 'Workspace', members: [...ownerMember, ...invitedMembers],
        }] };
        break;
        }
      case 'project':
        if (ownerEmail && !data.teams.find(team => team.id === projectTeamId)?.members.some(member => member.email === ownerEmail)) throw new Error('專案擁有者必須是所屬團隊成員。');
        next = { ...data, projects: [...data.projects, { id: makeTeamId(), teamId: projectTeamId, name, description, createdAt: Date.now(), ownerEmail, privacy: 'Public', priority: null, authorizedMemberEmails: [], authorizedMemberRoles: {}, externalMembers: [] }] };
        break;
      case 'renameTeam':
        next = { ...data, teams: data.teams.map(team => team.id === dialog.team.id ? { ...team, name } : team) };
        break;
      case 'editTeam':
        next = { ...data, teams: data.teams.map(team => team.id === dialog.team.id ? { ...team, name } : team) };
        break;
      case 'deleteTeam':
        next = { teams: data.teams.filter(team => team.id !== dialog.team.id), projects: data.projects.filter(project => project.teamId !== dialog.team.id) };
        break;
      case 'editProject':
      case 'renameProject':
        if (dialog.kind === 'editProject' && ownerEmail && !data.teams.find(team => team.id === projectTeamId)?.members.some(member => member.email === ownerEmail)) throw new Error('專案擁有者必須是所屬團隊成員。');
        next = { ...data, projects: data.projects.map(project => project.id !== dialog.project.id ? project :
          dialog.kind === 'editProject' ? { ...project, name, description, teamId: projectTeamId, ownerEmail, priority, authorizedMemberEmails: authorized, authorizedMemberRoles: authorizedRoles, externalMembers } : { ...project, name }) };
        if (dialog.kind === 'editProject' && dialog.project.teamId !== projectTeamId) {
          const { id, teamId: oldTeamId } = dialog.project;
          const moving = data.teams.find(team => team.id === oldTeamId)?.members.filter(member => member.projectId === id) ?? [];
          next.teams = data.teams.map(team => {
            if (team.id === oldTeamId) return { ...team, members: team.members.filter(member => member.projectId !== id) };
            if (team.id === projectTeamId) return { ...team, members: [...team.members, ...moving] };
            return team;
          });
        }
        break;
      case 'deleteProject':
        next = { ...data, projects: data.projects.filter(project => project.id !== dialog.project.id),
          teams: data.teams.map(team => ({ ...team, members: team.members.filter(member => member.projectId !== dialog.project.id) })) };
        break;
    }
    writeTeamData(next);
    setData(next);
    if (!next.teams.some(team => team.id === teamId)) setTeamId('');
    if (!next.teams.some(team => team.owner === owner)) setOwner('');
  }

  const editingProject = dialog && 'project' in dialog ? dialog.project : undefined;
  const currentProject = editingProject ? data.projects.find(item => item.id === editingProject.id) ?? editingProject : undefined;
  const editingTeam = dialog && 'team' in dialog ? dialog.team : undefined;
  const currentTeam = editingTeam ? data.teams.find(item => item.id === editingTeam.id) ?? editingTeam : undefined;
  const deleting = dialog?.kind === 'deleteTeam' || dialog?.kind === 'deleteProject';

  return <div className="page-container">
    <PageTitle title="團隊管理" subtitle="管理團隊、專案與成員。" actions={<div className="team-toolbar">
      <Link className="team-secondary" to={ROUTES.teamMembers}>成員管理</Link>
      <button className="team-secondary" onClick={() => open({ kind: 'project' })}>新增專案</button>
      <button className="primary-button" onClick={() => open({ kind: 'team' })}>新增團隊</button>
    </div>} />
    <p className="notice team-preview-note">目前為本機預覽，變更僅保存在此瀏覽器。</p>
    <section aria-label="團隊與專案">
      <div className="team-toolbar team-filters">
        <select className="field-control" aria-label="選擇團隊" value={teamId} onChange={event => setTeamId(event.target.value)}>
          <option value="">預設總覽</option>{data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
        <select className="field-control" aria-label="擁有者" value={owner} onChange={event => setOwner(event.target.value)}>
          <option value="">所有擁有者</option>{owners.map(name => <option key={name}>{name}</option>)}
        </select>
        <select className="field-control" aria-label="排序" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="newest">日期新到舊</option><option value="oldest">日期舊到新</option>
          <option value="az">名稱 A–Z</option><option value="za">名稱 Z–A</option>
        </select>
        <div className="team-toolbar">
          <button className="icon-control" aria-label="卡片檢視" aria-pressed={!list} onClick={() => setList(false)}><LayoutGrid size={19} /></button>
          <button className="icon-control" aria-label="列表檢視" aria-pressed={list} onClick={() => setList(true)}><List size={19} /></button>
        </div>
      </div>
      {rows.length ? <ul className={list ? 'team-results team-results-list' : 'team-results'}>
        {rows.map(({ team, project }) => {
          const id = project ? `project-${project.id}` : `team-${team.id}`;
          return <li className={`panel team-result${project ? ' is-project' : ''}`} key={id}
            role={project ? 'button' : undefined} tabIndex={project ? 0 : undefined}
            aria-label={project ? `開啟專案「${project.name}」` : undefined}
            onClick={() => { if (project) open({ kind: 'editProject', project }); }}
            onKeyDown={event => {
              if (project && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open({ kind: 'editProject', project }); }
            }}>
            <div className="team-result-identity"><small>{team.name}</small><h3>{project?.name ?? '尚無專案'}</h3></div>
            <p className="team-result-description">{project?.description ?? ''}</p>
            <div className="team-result-meta"><small className="team-owner">{team.owner}</small>
              <div className="team-result-badges">
                {project && <>
                <span className="privacy-badge">{privacyLabel(project.privacy ?? 'Public')}</span>
                {project.priority && <span className={`privacy-badge priority-badge priority-${project.priority}`}>{priorityLabel(project.priority)}</span>}
                </>}
              </div>
            </div>
            <div className="team-row-actions" onClick={event => event.stopPropagation()} onKeyDown={event => {
              event.stopPropagation(); if (event.key === 'Escape') setMenu(undefined);
            }} onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setMenu(undefined);
            }}>
              <button className="icon-control" aria-label={`${project?.name ?? team.name}更多選項`}
                aria-expanded={menu === id} onClick={() => setMenu(menu === id ? undefined : id)}><MoreHorizontal size={20} /></button>
              {menu === id && <div className="team-menu">
                {project ? <div className="team-menu-group team-menu-destructive">
                  <button className="team-menu-danger" onClick={() => open({ kind: 'deleteProject', project })}>刪除專案</button>
                </div> : <>
                  <div className="team-menu-group team-menu-destructive">
                    <button className="team-menu-danger" onClick={() => open({ kind: 'deleteTeam', team })}>刪除團隊</button>
                  </div>
                </>}
              </div>}
            </div>
          </li>;
        })}
      </ul> : <p className="panel">沒有符合條件的團隊或專案。</p>}
    </section>
    {dialog?.kind === 'editProject' && <ProjectEditDialog project={currentProject!} teams={data.teams} onClose={() => setDialog(null)} onSubmit={update}>
      <PrivacyCards label="專案隱私設定" value={currentProject?.privacy ?? 'Public'} options={[
        ['Public', '公開', '符合所屬團隊存取條件的成員可以查看。'], ['Private', '私人', '只有被授權的專案成員可以查看。'],
      ]} onChange={value => setConfirmPrivacy({ target: 'project', id: dialog.project.id, privacy: value as ProjectPrivacy })} />
      <PrivacyCards label="優先程度" value={priority ?? ''} options={[
        ['', '無標籤', '不設定專案優先標籤。'], ['high', '高優先', '需要優先處理。'], ['medium', '中優先', '一般優先程度。'], ['low', '低優先', '較低優先程度。'],
      ]} onChange={value => setPriority((value || null) as ProjectPriority)} />
      {(currentProject?.privacy ?? 'Public') === 'Private' && <ProjectMembers team={data.teams.find(item => item.id === currentProject?.teamId)} authorized={authorized} setAuthorized={setAuthorized} authorizedRoles={authorizedRoles} setAuthorizedRoles={setAuthorizedRoles} externalMembers={externalMembers} setExternalMembers={setExternalMembers} />}
    </ProjectEditDialog>}
    {dialog && dialog.kind !== 'editProject' && <TeamDialog title={titles[dialog.kind]} action={deleting ? '確認刪除' : dialog.kind === 'team' || dialog.kind === 'project' ? '建立' : '儲存'}
      onClose={() => setDialog(null)} onSubmit={update} disabled={dialog.kind === 'project' && !data.teams.length} danger={deleting}>
      {deleting ? <p>{dialog.kind === 'deleteTeam' ? `刪除「${dialog.team.name}」會一併刪除所屬專案。` :
        `確定要刪除「${editingProject?.name}」？`}</p> : <>
        {dialog.kind === 'project' && <label>團隊名稱
          <select name="teamId" className="field-control" required defaultValue={editingProject?.teamId || teamId}>
            <option value="" disabled>選擇團隊</option>
            {data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>}
        {dialog.kind === 'project' && <label>專案擁有者（選填）
          <select name="ownerEmail" className="field-control" defaultValue={editingProject?.ownerEmail ?? ''}>
            <option value="">尚未指派</option>{data.teams.flatMap(team => team.members.map(member => <option key={`${team.id}:${member.email}`} value={member.email}>{team.name} · {member.name || member.email}（{member.email}）</option>))}
          </select>
        </label>}
        {dialog.kind === 'project' && !data.teams.length && <p>請先建立團隊。</p>}
        <label>{dialog.kind === 'team' || dialog.kind === 'renameTeam' || dialog.kind === 'editTeam' ? '團隊名稱' : '專案名稱'}
          <input className="field-control" name="name" required maxLength={80} defaultValue={'team' in dialog ? dialog.team.name : ''} />
        </label>
        {dialog.kind === 'team' && <MemberQueue emails={emails} setEmails={setEmails} addLabel="加入" roles={memberRoles}
          onRoleChange={(email, role) => setMemberRoles(current => ({ ...current, [email]: role }))}
          onEmailAdded={email => setMemberRoles(current => ({ ...current, [email]: '檢視者' }))}
          onEmailRemoved={email => setMemberRoles(current => { const next = { ...current }; delete next[email]; return next; })} />}
        {dialog.kind === 'editTeam' && <PrivacyCards label="團隊隱私設定" value={currentTeam?.privacy ?? 'Workspace'} options={[
          ['Workspace', '工作區', '工作區成員可以找到並查看團隊。'], ['Private', '私人', '只有已獲授權的團隊成員可以查看，採邀請制。'],
        ]} onChange={value => setConfirmPrivacy({ target: 'team', id: dialog.team.id, privacy: value as TeamPrivacy })} />}
        {dialog.kind === 'project' && <label>專案簡述（非必填）
          <textarea className="field-control team-textarea" name="description" maxLength={400} />
        </label>}
      </>}
    </TeamDialog>}
    {confirmPrivacy && <TeamDialog title="確認隱私設定變更" action="確認變更" onClose={() => setConfirmPrivacy(null)} onSubmit={() => {
      const next = confirmPrivacy.target === 'team' ? { ...data, teams: data.teams.map(item => item.id === confirmPrivacy.id ? { ...item, privacy: confirmPrivacy.privacy as TeamPrivacy } : item) } :
        { ...data, projects: data.projects.map(item => item.id === confirmPrivacy.id ? { ...item, privacy: confirmPrivacy.privacy as ProjectPrivacy } : item) };
      writeTeamData(next); setData(next);
      if (confirmPrivacy.target === 'project') setDialog(current => current && 'project' in current ? { ...current, project: { ...current.project, privacy: confirmPrivacy.privacy as ProjectPrivacy } } : current);
      if (confirmPrivacy.target === 'team') setDialog(current => current && 'team' in current ? { ...current, team: { ...current.team, privacy: confirmPrivacy.privacy as TeamPrivacy } } : current);
      setConfirmPrivacy(null);
    }}><p>確認將隱私設定變更為「{privacyLabel(confirmPrivacy.privacy)}」？</p></TeamDialog>}
  </div>;
}

function PrivacyCards({ label, value, options, onChange }: { label: string; value: string; options: [string, string, string][]; onChange: (value: string) => void }) {
  return <fieldset className="privacy-fieldset"><legend>{label}</legend><div className="privacy-options">{options.map(([option, optionLabel, description]) => <button key={option} type="button"
    className={`privacy-option${value === option ? ' is-selected' : ''}`} aria-pressed={value === option} onClick={() => { if (value !== option) onChange(option); }}>
    <strong>{optionLabel}</strong><span>{description}</span></button>)}</div></fieldset>;
}

function ProjectMembers({ team, authorized, setAuthorized, authorizedRoles, setAuthorizedRoles, externalMembers, setExternalMembers }: {
  team?: Team;
  authorized: string[];
  setAuthorized: (emails: string[]) => void;
  authorizedRoles: Record<string, ProjectMemberRole>;
  setAuthorizedRoles: (roles: Record<string, ProjectMemberRole>) => void;
  externalMembers: ExternalProjectMember[];
  setExternalMembers: (members: ExternalProjectMember[]) => void;
}) {
  const [email, setEmail] = useState(''); const [error, setError] = useState('');
  const [teamEmail, setTeamEmail] = useState(''); const [teamEmailMessage, setTeamEmailMessage] = useState('');
  const teamMembers = team?.members ?? [];
  function addTeamMember() {
    const normalized = teamEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) { setTeamEmailMessage('請輸入有效的 Email。'); return; }
    const member = teamMembers.find(item => item.email.trim().toLowerCase() === normalized);
    if (!member) { setTeamEmailMessage('此 Email 不屬於目前團隊。'); return; }
    if (authorized.some(item => item.trim().toLowerCase() === normalized)) { setTeamEmailMessage('此團隊成員已獲授權。'); return; }
    setAuthorized([...authorized, member.email]);
    setAuthorizedRoles({ ...authorizedRoles, [member.email]: '檢視者' });
    setTeamEmail(''); setTeamEmailMessage(`${member.email} 已加入專案授權名單。`);
  }
  function addExternal() { const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) { setError('請輸入有效的 Email。'); return; }
    if (externalMembers.some(member => member.email === normalized) || teamMembers.some(member => member.email.toLowerCase() === normalized)) { setError('此 Email 已在成員清單中。'); return; }
    setExternalMembers([...externalMembers, { email: normalized, role: '檢視者' }]); setEmail(''); setError('');
  }
  return <section className="project-members"><h3>私人專案成員</h3><div><h4>團隊成員</h4>
    <div className="team-toolbar project-team-member-add"><input className="field-control" type="email" value={teamEmail} maxLength={254} placeholder="輸入團隊成員 Email" aria-label="輸入團隊成員 Email"
      onChange={event => { setTeamEmail(event.target.value); setTeamEmailMessage(''); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addTeamMember(); } }} />
      <button type="button" className="team-secondary" onClick={addTeamMember}>加入</button></div>
    {teamEmailMessage && <p role="status">{teamEmailMessage}</p>}
    {teamMembers.length ? teamMembers.map(member => {
      const memberIsAuthorized = authorized.some(item => item.trim().toLowerCase() === member.email.trim().toLowerCase());
      return <label className="member-choice" key={member.email}><input type="checkbox" checked={memberIsAuthorized} onChange={event => {
        if (event.target.checked) {
          setAuthorized([...authorized, member.email]);
          setAuthorizedRoles({ ...authorizedRoles, [member.email]: authorizedRoles[member.email] ?? '檢視者' });
        } else {
          setAuthorized(authorized.filter(item => item.trim().toLowerCase() !== member.email.trim().toLowerCase()));
          const next = { ...authorizedRoles }; delete next[member.email]; setAuthorizedRoles(next);
        }
      }} />{member.name || member.email} <small>{member.email}</small></label>;
    }) : <p className="notice">團隊目前沒有可授權的成員。</p>}
    </div><div><h4>外部專案成員</h4><div className="team-toolbar"><input className="field-control" type="email" value={email} maxLength={254} placeholder="name@example.com" aria-label="邀請成員 Email" onChange={event => setEmail(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addExternal(); } }} /><button type="button" className="team-secondary" onClick={addExternal}>邀請成員</button></div>{error && <p role="alert">{error}</p>}
    {externalMembers.map(member => <div className="external-member" key={member.email}><span>{member.email}</span><select className="field-control" value={member.role} aria-label={`${member.email}的角色`} onChange={event => setExternalMembers(externalMembers.map(item => item.email === member.email ? { ...item, role: event.target.value as ProjectMemberRole } : item))}><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select><button type="button" className="icon-control" aria-label={`移除成員 ${member.email}`} onClick={() => setExternalMembers(externalMembers.filter(item => item.email !== member.email))}>×</button></div>)}
    </div></section>;
}

function privacyLabel(value: TeamPrivacy | ProjectPrivacy) {
  return value === 'Workspace' ? '工作區' : value === 'Public' ? '公開' : '私人';
}

function priorityLabel(value: Exclude<ProjectPriority, null>) {
  return value === 'high' ? '高優先' : value === 'medium' ? '中優先' : '低優先';
}
