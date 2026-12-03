import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { MoreHorizontal, Settings } from 'lucide-react';
import { ROUTES } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog, { MemberQueue } from '../features/teams/TeamDialog';
import ProjectEditDialog from '../features/teams/ProjectEditDialog';
import ProjectMembersDialog, { type ManagedMember } from '../features/teams/ProjectMembersDialog';
import { makeTeamId, readTeamData, writeTeamData, type Member, type ProjectMemberRole, type Project, type Role } from '../features/teams/teamStore';
import { accountNameKey, getRegisteredAccountDetails } from '../features/profile/api/registrationApi';

type Dialog =
  | { kind: 'editTeam'; teamId: string }
  | { kind: 'invite' | 'addMembers'; teamId: string }
  | { kind: 'invitations'; teamId: string }
  | { kind: 'deleteProject'; teamId: string; project: Project }
  | { kind: 'deleteTeam'; teamId: string }
  | { kind: 'memberDetails' | 'removeMember'; teamId: string; member: Member; scope?: string };

type MemberRow = { teamId: string; teamName: string; member: Member };
const OVERVIEW = 'overview';

export default function TeamMembersPage() {
  const [data, setData] = useState(readTeamData);
  const [searchParams, setSearchParams] = useSearchParams();
  const [teamId, setTeamId] = useState<string>(() => searchParams.get('team') || OVERVIEW);
  const [projectId, setProjectId] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [managingProject, setManagingProject] = useState<Project | null>(null);
  const [emails, setEmails] = useState<string[]>([]);
  const [menu, setMenu] = useState<'team' | string>();
  const [status, setStatus] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const team = data.teams.find(item => item.id === teamId);
  const currentUserName = localStorage.getItem(accountNameKey)?.trim();
  const currentUserEmail = getRegisteredAccountDetails()?.email?.trim().toLowerCase();
  const canManageTeam = (target: typeof data.teams[number]) => {
    const currentIsOwner = currentUserEmail && (
      target.ownerEmail?.trim().toLowerCase() === currentUserEmail ||
      target.members.some(member => member.email.trim().toLowerCase() === currentUserEmail && member.role === '擁有者')
    );
    const legacyOwnerName = !target.ownerEmail && currentUserName === target.owner;
    return Boolean(currentIsOwner || legacyOwnerName);
  };
  const overview = teamId === OVERVIEW;
  const projects = team ? data.projects.filter(project => project.teamId === teamId) : [];
  const members: MemberRow[] = (overview ? data.teams : team ? [team] : []).flatMap(item =>
    item.members
      .filter(member => !projectId || (item.id === teamId && member.projectId === projectId))
      .map(member => ({ teamId: item.id, teamName: item.name, member })),
  );

  useEffect(() => {
    const account = getRegisteredAccountDetails();
    const ownerEmail = account?.email?.trim().toLowerCase();
    if (!account || !ownerEmail) return;
    let changed = false;
    const teams = data.teams.map(item => {
      if (item.ownerEmail || item.owner !== account.displayName) return item;
      changed = true;
      const hasOwnerMembership = item.members.some(member => !member.projectId && member.email.trim().toLowerCase() === ownerEmail);
      const members = hasOwnerMembership
        ? item.members.map(member => !member.projectId && member.email.trim().toLowerCase() === ownerEmail ? { ...member, name: account.displayName, role: '擁有者' as const } : member)
        : [...item.members, { email: ownerEmail, name: account.displayName, role: '擁有者' as const }];
      return { ...item, ownerEmail, members };
    });
    if (changed) {
      const next = { ...data, teams };
      writeTeamData(next);
      setData(next);
    }
  }, []);

  useEffect(() => {
    const requestedTeam = searchParams.get('team');
    setTeamId(requestedTeam && data.teams.some(item => item.id === requestedTeam) ? requestedTeam : OVERVIEW);
  }, [searchParams, data.teams]);

  useEffect(() => {
    if (!menu) return;
    function closeOnOutside(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(undefined);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(undefined);
    }
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menu]);

  function persist(next: typeof data) {
    writeTeamData(next);
    setData(next);
  }

  function saveProject(form: FormData) {
    if (!editingProject) return;
    const name = String(form.get('name') ?? '').trim();
    if (!name) throw new Error('請輸入專案名稱。');
    const teamId = String(form.get('teamId') ?? editingProject.teamId);
    const ownerEmail = String(form.get('ownerEmail') ?? '') || undefined;
    if (ownerEmail && !data.teams.find(item => item.id === teamId)?.members.some(member => member.email === ownerEmail)) throw new Error('專案擁有者必須是所屬團隊成員。');
    const updated = { ...editingProject, name, description: String(form.get('description') ?? '').trim(), teamId, ownerEmail };
    const next = { ...data, projects: data.projects.map(item => item.id === updated.id ? updated : item) };
    if (teamId !== editingProject.teamId) {
      const moving = data.teams.find(item => item.id === editingProject.teamId)?.members.filter(member => member.projectId === editingProject.id) ?? [];
      next.teams = data.teams.map(item => item.id === editingProject.teamId ? { ...item, members: item.members.filter(member => member.projectId !== editingProject.id) } : item.id === teamId ? { ...item, members: [...item.members, ...moving] } : item);
    }
    persist(next);
    setEditingProject(null);
  }

  function saveProjectMembers(members: ManagedMember[]) {
    if (!managingProject) return;
    const project = data.projects.find(item => item.id === managingProject.id);
    if (!project) throw new Error('找不到此專案，請重新整理後再試。');
    const authorized = members.filter(member => member.source === 'team');
    const external: Project['externalMembers'] = members.filter(member => member.source === 'external').map(({ email, role }) => ({ email, role }));
    const authorizedMemberEmails = authorized.map(member => member.email);
    const authorizedMemberRoles = Object.fromEntries(authorized.map(member => [member.email, member.role]));
    const next = {
      ...data,
      projects: data.projects.map(item => item.id === project.id ? { ...item, authorizedMemberEmails, authorizedMemberRoles, externalMembers: external } : item),
      teams: data.teams.map(item => item.id !== project.teamId ? item : {
        ...item,
        members: item.members.flatMap(member => {
          if (member.projectId !== project.id) return [member];
          const retained = members.find(projectMember => projectMember.email.trim().toLowerCase() === member.email.trim().toLowerCase());
          return retained ? [{ ...member, role: retained.role }] : [];
        }),
      }),
    };
    persist(next);
    setStatus('專案成員與權限已更新至此瀏覽器的預覽資料。');
  }

  function saveMembers() {
    if (!team) return;
    const existing = new Set(team.members.map(member => member.email.trim().toLowerCase()));
    if (emails.some(email => existing.has(email))) throw new Error('此 Email 已是目前團隊成員。');
    const next = { ...data, teams: data.teams.map(item => item.id !== teamId ? item : {
      ...item,
      members: [...item.members, ...emails.map(email => ({ email, role: '檢視者' as const, projectId: projectId || undefined }))],
    }) };
    persist(next);
    setStatus('已儲存到此瀏覽器的預覽名單；目前不會寄送 Email。');
  }

  function saveDialog(form: FormData) {
    if (!dialog) return;
    const currentTeam = data.teams.find(item => item.id === dialog.teamId);
    if (!currentTeam) throw new Error('找不到此團隊，請重新整理後再試。');
    if (dialog.kind === 'deleteProject') {
      persist({ ...data, projects: data.projects.filter(project => project.id !== dialog.project.id), teams: data.teams.map(item => ({
        ...item, members: item.members.filter(member => member.projectId !== dialog.project.id),
      })) });
      setStatus(`專案「${dialog.project.name}」及其專案成員關聯已移除。`);
      return;
    }
    if (dialog.kind === 'editTeam') {
      const name = String(form.get('name') ?? '').trim();
      if (!name) throw new Error('團隊名稱不可空白。');
      const description = String(form.get('description') ?? '').trim();
      persist({ ...data, teams: data.teams.map(item => item.id === dialog.teamId ? { ...item, name, description } : item) });
      setStatus('團隊資訊已更新至此瀏覽器的預覽資料。');
      return;
    }
    if (dialog.kind === 'invite') {
      const email = String(form.get('email') ?? '').trim().toLowerCase();
      const role = String(form.get('role') ?? '檢視者') as ProjectMemberRole;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('請輸入有效的 Email。');
      if (currentTeam.members.some(member => member.email.trim().toLowerCase() === email)) throw new Error('此 Email 已加入目前團隊。');
      if ((data.invitations ?? []).some(invitation => invitation.teamId === dialog.teamId && invitation.email.toLowerCase() === email && invitation.status === 'pending')) {
        throw new Error('此 Email 已有待接受的邀請。');
      }
      persist({ ...data, invitations: [...(data.invitations ?? []), { id: makeTeamId(), teamId: dialog.teamId, email, role, createdAt: Date.now(), status: 'pending' }] });
      setStatus('邀請已加入本機預覽的待接受清單；目前不會寄送 Email。');
      return;
    }
    if (dialog.kind === 'deleteTeam') {
      const next = {
        ...data,
        teams: data.teams.filter(item => item.id !== dialog.teamId),
        projects: data.projects.filter(project => project.teamId !== dialog.teamId),
        invitations: (data.invitations ?? []).filter(invitation => invitation.teamId !== dialog.teamId),
      };
      persist(next);
      if (teamId === dialog.teamId) {
        setTeamId(OVERVIEW);
        setSearchParams({});
        setProjectId('');
      }
      setStatus(`已從本機預覽移除「${currentTeam.name}」及其所屬專案、成員和邀請。`);
      return;
    }
    if (dialog.kind === 'memberDetails') {
      const canManage = canManageTeam(currentTeam);
      if (!canManage) throw new Error('只有團隊擁有者可以編輯成員角色或備註。');
      const role = dialog.member.role === '擁有者' ? '擁有者' : String(form.get('role') ?? '') as Role;
      if (dialog.member.role !== '擁有者' && role !== '編輯者' && role !== '檢視者') throw new Error('請選擇有效的團隊角色。');
      const teamNote = String(form.get('teamNote') ?? '').trim();
      persist({ ...data, teams: data.teams.map(item => item.id !== dialog.teamId ? item : {
        ...item, members: item.members.map(member => member.email !== dialog.member.email ? member : {
          ...member, ...(member.projectId === dialog.scope ? { role } : {}), teamNote: teamNote || undefined,
        }),
      }) });
      setStatus('成員角色與團隊備註已更新至本機預覽資料。');
      return;
    }
    if (dialog.kind === 'removeMember') {
      if (dialog.member.role === '擁有者') throw new Error('無法移除團隊擁有者，請先移轉擁有權。');
      persist({ ...data, teams: data.teams.map(item => item.id !== dialog.teamId ? item : {
        ...item, members: item.members.filter(member => !(member.email === dialog.member.email && member.projectId === dialog.scope)),
      }) });
      setStatus(`${dialog.member.email} 已從目前團隊/專案範圍移除。`);
    }
  }

  function cancelInvitation(id: string) {
    try {
      persist({ ...data, invitations: (data.invitations ?? []).filter(invitation => invitation.id !== id) });
      setStatus('待接受邀請已從本機預覽清單取消。');
    } catch {
      setStatus('無法取消邀請，請再試一次。');
    }
  }

  const selectedMember = dialog && 'member' in dialog ? dialog.member : undefined;
  const dialogTeam = dialog ? data.teams.find(item => item.id === dialog.teamId) : undefined;
  const teamInvitations = dialog?.kind === 'invitations' ? (data.invitations ?? []).filter(item => item.teamId === dialog.teamId && item.status === 'pending') : [];
  const destructive = dialog?.kind === 'deleteTeam' || dialog?.kind === 'deleteProject' || dialog?.kind === 'removeMember';
  const canEditMember = dialog?.kind === 'memberDetails' && dialogTeam ? canManageTeam(dialogTeam) : false;
  const title = dialog?.kind === 'editTeam' ? '編輯團隊資訊'
    : dialog?.kind === 'invite' ? '邀請團隊成員'
    : dialog?.kind === 'addMembers' ? '新增成員'
    : dialog?.kind === 'invitations' ? '待接受邀請'
    : dialog?.kind === 'deleteTeam' ? '刪除團隊'
    : dialog?.kind === 'deleteProject' ? '刪除專案'
    : dialog?.kind === 'memberDetails' ? '成員詳細資料'
    : dialog?.kind === 'removeMember' ? '移除團隊成員' : '';

  return <div className="page-container">
    <PageTitle title="團隊成員管理" subtitle="查看成員與專案存取權限。"
      actions={<div className="team-toolbar">
        <Link className="team-secondary" to={ROUTES.teamMembers}>返回</Link>
        <Link className="primary-button team-header-primary" to={ROUTES.teams}>團隊管理</Link>
      </div>} />
    <p className="notice team-preview-note">目前為本機預覽。成員與邀請不會寄信，權限及團隊變更只會記錄在此瀏覽器。</p>
    <div className="team-toolbar team-filters">
      <select className="field-control" aria-label="團隊" value={teamId} onChange={event => {
        const nextTeamId = event.target.value;
        setTeamId(nextTeamId); setSearchParams(nextTeamId === OVERVIEW ? {} : { team: nextTeamId }); setProjectId(''); setStatus(''); setMenu(undefined);
      }}>
        <option value={OVERVIEW}>總覽</option>
        {data.teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      {team && <div className="team-row-actions" ref={menu === 'team' ? menuRef : undefined}>
        <button type="button" className="icon-control" aria-label="團隊設定選單" aria-haspopup="menu" aria-expanded={menu === 'team'}
          onClick={() => setMenu(menu === 'team' ? undefined : 'team')}><Settings size={20} /></button>
        {menu === 'team' && team && <div className="team-menu" role="menu">
          <div className="team-menu-group">
            <span className="team-menu-label">團隊操作</span>
            <button role="menuitem" onClick={() => { setDialog({ kind: 'editTeam', teamId }); setMenu(undefined); }}>編輯團隊資訊</button>
            <button role="menuitem" onClick={() => { setDialog({ kind: 'invitations', teamId }); setMenu(undefined); }}>查看待接受邀請</button>
          </div>
          <div className="team-menu-group team-menu-destructive">
            <button role="menuitem" className="team-menu-danger" onClick={() => { setDialog({ kind: 'deleteTeam', teamId }); setMenu(undefined); }}>刪除團隊</button>
          </div>
        </div>}
      </div>}
      {!overview && <select className="field-control" aria-label="專案" value={projectId} onChange={event => { setProjectId(event.target.value); setStatus(''); }}>
        <option value="">團隊成員</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>}
      {!overview && <button type="button" className="primary-button" disabled={!team} onClick={() => { setEmails([]); setDialog({ kind: 'addMembers', teamId }); }}>新增成員</button>}
    </div>
    {status && <p role="status" className="team-feedback">{status}</p>}
    {overview ? <section className="team-overview-list" aria-label="團隊與專案">
      {data.teams.length ? data.teams.map(item => {
        const projects = data.projects.filter(project => project.teamId === item.id);
        return <article className="panel team-overview-group" key={item.id}>
          <header className="team-overview-header">
            <div><h2>{item.name}</h2><p>{projects.length} 個專案</p></div>
            <Link className="team-secondary" to={`${ROUTES.teamMembers}?team=${encodeURIComponent(item.id)}`}>管理成員</Link>
          </header>
          {projects.length ? <ul className="team-overview-projects">{projects.map(project => {
            const projectOwner = project.ownerEmail ? item.members.find(member => member.email.toLowerCase() === project.ownerEmail?.toLowerCase()) : undefined;
            return <li className="team-overview-project cursor-pointer" key={project.id} role="button" tabIndex={0} aria-label={`管理「${project.name}」的專案成員`}
              onClick={() => { setEditingProject(null); setDialog(null); setManagingProject(project); }} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setEditingProject(null); setDialog(null); setManagingProject(project); } }}>
              <div className="team-overview-project-info"><h3>{project.name}</h3><p>專案擁有者：{projectOwner?.name || '尚未指派'} · {projectOwner?.email || '尚未指派'}</p></div>
              <div className="team-row-actions" ref={menu === `project:${project.id}` ? menuRef : undefined} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
                <button type="button" className="icon-control" aria-label={`${project.name}專案操作`} aria-haspopup="menu" aria-expanded={menu === `project:${project.id}`}
                  onClick={() => setMenu(menu === `project:${project.id}` ? undefined : `project:${project.id}`)}><MoreHorizontal size={20} /></button>
                {menu === `project:${project.id}` && <div className="team-menu" role="menu">
                  <button role="menuitem" onClick={() => { setManagingProject(null); setDialog(null); setEditingProject(project); setMenu(undefined); }}>編輯專案</button>
                  <button role="menuitem" className="team-menu-danger" onClick={() => { setEditingProject(null); setManagingProject(null); setDialog({ kind: 'deleteProject', teamId: item.id, project }); setMenu(undefined); }}>刪除專案</button>
                </div>}
              </div>
            </li>;
          })}</ul> : <p className="team-overview-empty">此團隊目前沒有專案。</p>}
        </article>;
      }) : <div className="panel team-empty-state"><p>目前沒有團隊或專案。</p><Link className="team-secondary" to={ROUTES.teams}>前往建立團隊</Link></div>}
    </section> : !team || !members.length ? <div className="panel team-empty-state"><p>{!team ? '找不到所選團隊。' : '目前沒有成員。'}</p>
      {!team && <Link className="team-secondary" to={ROUTES.teams}>前往團隊管理</Link>}</div> : <div className="panel team-table-wrap">
      <table className="team-table">
        <thead><tr>{overview && <th scope="col">團隊</th>}<th scope="col">名稱</th><th scope="col">Email</th><th scope="col">權限</th><th scope="col">操作</th></tr></thead>
        <tbody>{members.map(({ teamId: memberTeamId, teamName, member }) => {
          const key = `${memberTeamId}:${member.email}:${member.projectId ?? ''}`;
          return <tr key={key} onClick={() => setDialog({ kind: 'memberDetails', teamId: memberTeamId, member, scope: member.projectId })} tabIndex={0}
            onKeyDown={event => { if (event.key === 'Enter') setDialog({ kind: 'memberDetails', teamId: memberTeamId, member, scope: member.projectId }); }}>
            {overview && <td>{teamName}</td>}
            <td>{member.name || '—'}</td><td>{member.email}</td>
            <td>{member.role}</td>
            <td><div className="team-row-actions" ref={menu === key ? menuRef : undefined} onClick={event => event.stopPropagation()}>
              <button type="button" className="icon-control" aria-label={`${member.email}的更多操作`} aria-haspopup="menu" aria-expanded={menu === key}
                onClick={() => setMenu(menu === key ? undefined : key)}><MoreHorizontal size={20} /></button>
              {menu === key && <div className="team-menu team-member-menu" role="menu">
                <div className="team-menu-group">
                  <button role="menuitem" onClick={() => { setDialog({ kind: 'memberDetails', teamId: memberTeamId, member, scope: member.projectId }); setMenu(undefined); }}>編輯成員</button>
                </div>
                <div className="team-menu-group team-menu-destructive">
                  <button role="menuitem" className="team-menu-danger" onClick={() => { setDialog({ kind: 'removeMember', teamId: memberTeamId, member, scope: member.projectId }); setMenu(undefined); }}>移除成員</button>
                </div>
              </div>}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}

    {dialog && dialogTeam && <TeamDialog key={`${dialog.kind}:${dialog.teamId}:${'member' in dialog ? dialog.member.email + (dialog.scope ?? '') : ''}`}
      title={title} action={dialog.kind === 'deleteTeam' || dialog.kind === 'deleteProject' ? '確認刪除' : dialog.kind === 'removeMember' ? '確認移除' : dialog.kind === 'invitations' || dialog.kind === 'memberDetails' && !canEditMember ? '完成' : dialog.kind === 'invite' ? '送出邀請' : '儲存'}
      onClose={() => setDialog(null)} onSubmit={dialog.kind === 'addMembers' ? saveMembers : dialog.kind === 'memberDetails' && !canEditMember ? () => undefined : saveDialog} danger={Boolean(destructive)}
      disabled={(dialog.kind === 'addMembers' && !emails.length)}>
      {dialog.kind === 'editTeam' && <>
        <label>團隊名稱（必填）<input className="field-control" name="name" required maxLength={80} defaultValue={dialogTeam.name} /></label>
        <label>團隊描述（選填）<textarea className="field-control team-textarea" name="description" maxLength={400} defaultValue={dialogTeam.description ?? ''} /></label>
      </>}
      {dialog.kind === 'invite' && <>
        <label>受邀者 Email<input className="field-control" name="email" type="email" required maxLength={254} placeholder="name@example.com" /></label>
        <label>團隊角色<select className="field-control" name="role" defaultValue="檢視者"><option value="編輯者">編輯者</option><option value="檢視者">檢視者</option></select></label>
        <p className="notice">邀請只會保存於此瀏覽器，尚未串接寄信或後端接受流程。</p>
      </>}
      {dialog.kind === 'addMembers' && <>
        <MemberQueue emails={emails} setEmails={setEmails} />
        <p className="notice">新增成員只會記錄在此瀏覽器的預覽名單，不會寄送 Email。</p>
      </>}
      {dialog.kind === 'invitations' && <div className="team-invitation-list">
        {teamInvitations.length ? teamInvitations.map(invitation => <div className="team-invitation" key={invitation.id}>
          <span><strong>{invitation.email}</strong><small>{new Date(invitation.createdAt).toLocaleDateString('zh-TW')} · {invitation.role} · 待接受</small></span>
          <button type="button" className="team-secondary" onClick={() => cancelInvitation(invitation.id)}>取消邀請</button>
        </div>) : <p className="notice">目前沒有待接受邀請。</p>}
      </div>}
      {dialog.kind === 'deleteProject' && <p>確定要刪除「{dialog.project.name}」？這會移除此專案及其專案成員關聯，不會刪除會員帳號或團隊成員身分。</p>}
      {dialog.kind === 'deleteTeam' && <p>確定要刪除「{dialogTeam.name}」？刪除會影響團隊底下的專案及成員存取權限，並依目前預覽資料規則一併移除所屬專案和專案成員。</p>}
      {dialog.kind === 'memberDetails' && selectedMember && <>
        <div className="team-member-profile">
          <div className="team-avatar" aria-hidden="true">{(selectedMember.name || selectedMember.email).slice(0, 1).toUpperCase()}</div>
          <dl><dt>姓名</dt><dd>{selectedMember.name || '未提供'}</dd><dt>Email</dt><dd>{selectedMember.email}</dd></dl>
        </div>
        <label>團隊角色<select className="field-control" name="role" defaultValue={selectedMember.role} disabled={!canManageTeam(dialogTeam) || selectedMember.role === '擁有者'}>
          <option value="擁有者">擁有者</option><option value="編輯者">編輯者</option><option value="檢視者">檢視者</option>
        </select></label>
        {canManageTeam(dialogTeam) ? <label>團隊備註<textarea className="field-control team-textarea" name="teamNote" maxLength={1000} defaultValue={selectedMember.teamNote ?? ''} placeholder="僅供此團隊管理者查看的備註" /></label>
          : <p className="notice">團隊備註僅限團隊擁有者查看。此預覽資料不包含登入者角色授權資訊。</p>}
        {currentUserName !== dialogTeam.owner && <p className="notice">此成員資料為唯讀。</p>}
        {selectedMember.role === '擁有者' && currentUserName === dialogTeam.owner && <p className="notice">擁有者角色受到保護，無法在此變更；團隊備註仍可編輯。</p>}
      </>}
      {dialog.kind === 'removeMember' && selectedMember && <p>確定要將此成員移出目前團隊嗎？移除後，該成員將無法再存取此團隊的內容。此操作只會移除目前選取的團隊/專案成員記錄，不會刪除會員帳號或其他團隊資料。</p>}
    </TeamDialog>}
    {editingProject && <ProjectEditDialog project={data.projects.find(item => item.id === editingProject.id) ?? editingProject} teams={data.teams} onClose={() => setEditingProject(null)} onSubmit={saveProject} />}
    {managingProject && data.teams.find(item => item.id === managingProject.teamId) && <ProjectMembersDialog
      project={data.projects.find(item => item.id === managingProject.id) ?? managingProject}
      team={data.teams.find(item => item.id === managingProject.teamId)!}
      onClose={() => setManagingProject(null)} onSubmit={saveProjectMembers} />}
  </div>;
}
