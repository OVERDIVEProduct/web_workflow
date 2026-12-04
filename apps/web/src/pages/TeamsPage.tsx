<<<<<<< Updated upstream
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { MoreHorizontal } from 'lucide-react';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import { ROUTES } from '../app/routes';
=======
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { MoreHorizontal, ChevronDown, ChevronRight } from 'lucide-react';
import BoardViewToggle from '../components/ui/BoardViewToggle';
>>>>>>> Stashed changes
import PageTitle from '../components/ui/PageTitle';
import TeamDialog, { MemberQueue } from '../features/teams/TeamDialog';
import { makeTeamId, readTeamData, writeTeamData, type Team, type Project } from '../features/teams/teamStore';
import { ROUTES, type TeamRouteState, type TeamOverviewState } from '../app/routes';
import { accountNameKey, getRegisteredAccountDetails } from '../features/profile/api/registrationApi';

type Dialog = { kind: 'team' | 'project' } | { kind: 'editTeam' | 'deleteTeam'; team: Team } | { kind: 'deleteProject'; project: Project };

export default function TeamsPage() {
  const location = useLocation();
  const routeState = (location.state as TeamRouteState | null)?.teamOverview;
  const [data, setData] = useState(readTeamData);
  const [expanded, setExpanded] = useState<string[]>(() => routeState?.expanded ?? []);
  const [teamId, setTeamId] = useState(() => routeState?.teamId ?? '');
  const [sort, setSort] = useState(() => routeState?.sort ?? 'newest');
  const [owner, setOwner] = useState(() => routeState?.owner ?? '');
  const [list, setList] = useState(() => routeState?.list ?? true);
  const [inviteEmails, setInviteEmails] = useState<string[]>([]);
  const [params] = useSearchParams();
  const query = params.get('q')?.trim().toLocaleLowerCase() ?? '';
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<string>();
  const navigate = useNavigate();
  const overviewState: TeamOverviewState = { search: location.search, teamId, sort, owner, list, expanded };
  const owners = [...new Set(data.teams.map(team => team.owner))];
  const teams = useMemo(() => data.teams.filter(team => (!teamId || team.id === teamId) && (!owner || team.owner === owner) &&
    (!query || team.name.toLocaleLowerCase().includes(query) || data.projects.some(project => project.teamId === team.id && `${project.name} ${project.description}`.toLocaleLowerCase().includes(query))))
    .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt), [data, owner, query, sort, teamId]);
  const hasUnassignedProjects = data.projects.some(project => !data.teams.some(team => team.id === project.teamId) && (!query || `未歸屬團隊 ${project.name} ${project.description}`.toLocaleLowerCase().includes(query)) && !owner && !teamId);

  function save(form: FormData) {
    if (!dialog) return;
    const name = String(form.get('name') ?? '').trim();
    if (!name && !dialog.kind.startsWith('delete')) throw new Error('請輸入名稱。');
    let next = data;
    if (dialog.kind === 'team') {
      const account = getRegisteredAccountDetails();
      const teamId = makeTeamId();
      const invitations = inviteEmails.map(email => ({ id: makeTeamId(), teamId, email, createdAt: Date.now(), status: 'pending' as const }));
      next = { ...data, teams: [...data.teams, { id: teamId, name, owner: account?.displayName || localStorage.getItem(accountNameKey)?.trim() || '訪客', ownerEmail: account?.email?.trim().toLowerCase(), createdAt: Date.now(), members: [], privacy: 'Workspace' }], invitations: [...(data.invitations ?? []), ...invitations] };
    } else if (dialog.kind === 'project') {
      const teamId = String(form.get('teamId') ?? '');
      const ownerEmail = String(form.get('ownerEmail') ?? '') || undefined;
      if (ownerEmail && !data.teams.find(team => team.id === teamId)?.members.some(member => member.email === ownerEmail)) throw new Error('專案擁有者必須是所屬團隊成員。');
      next = { ...data, projects: [...data.projects, { id: makeTeamId(), teamId, name, description: String(form.get('description') ?? '').trim(), createdAt: Date.now(), ownerEmail, priority: null, privacy: 'Public', authorizedMemberEmails: [], authorizedMemberRoles: {}, externalMembers: [] }] };
    } else if (dialog.kind === 'editTeam') {
      next = { ...data, teams: data.teams.map(team => team.id === dialog.team.id ? { ...team, name } : team) };
    } else if (dialog.kind === 'deleteTeam') {
      next = { ...data, teams: data.teams.filter(team => team.id !== dialog.team.id), projects: data.projects.filter(project => project.teamId !== dialog.team.id), invitations: (data.invitations ?? []).filter(invitation => invitation.teamId !== dialog.team.id) };
    } else if (dialog.kind === 'deleteProject') {
      next = { ...data, projects: data.projects.filter(project => project.id !== dialog.project.id) };
    }
    writeTeamData(next); setData(next); setDialog(null); setMenu(undefined);
  }

  return <div className="page-container">
    <PageTitle title="團隊管理" subtitle="管理團隊與所屬專案。" actions={<div className="team-toolbar"><button className="team-secondary" onClick={() => setDialog({ kind: 'project' })}>新增專案</button><button className="primary-button" onClick={() => { setInviteEmails([]); setDialog({ kind: 'team' }); }}>新增團隊</button></div>} />
    <p className="notice team-preview-note">目前為本機預覽，變更僅保存在此瀏覽器。</p>
    <section aria-label="團隊與專案">
<<<<<<< Updated upstream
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
=======
      <div className="team-toolbar team-filters"><select className="field-control" aria-label="選擇團隊" value={teamId} onChange={event => setTeamId(event.target.value)}><option value="">所有團隊</option>{data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select><select className="field-control" aria-label="擁有者" value={owner} onChange={event => setOwner(event.target.value)}><option value="">所有擁有者</option>{owners.map(item => <option key={item}>{item}</option>)}</select>
        <select className="field-control" aria-label="排序" value={sort} onChange={event => setSort(event.target.value)}><option value="newest">日期新到舊</option><option value="oldest">日期舊到新</option><option value="az">名稱 A–Z</option><option value="za">名稱 Z–A</option></select>
        <BoardViewToggle list={list} onChange={setList} label="團隊檢視方式" />
>>>>>>> Stashed changes
      </div>
      {teams.length || hasUnassignedProjects ? <ul className={`team-overview-list${list ? ' team-overview-list-rows' : ''}`}>
        {teams.map(team => {
          const teamMatchesQuery = team.name.toLocaleLowerCase().includes(query);
          const projects = data.projects.filter(project => data.teams.some(item => item.id === project.teamId) && project.teamId === team.id).filter(project => !query || teamMatchesQuery || `${project.name} ${project.description}`.toLocaleLowerCase().includes(query))
            .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt);
          const isOpen = expanded.includes(team.id);
          const teamMenu = `team-${team.id}`;
          return <li className="panel team-overview-group" key={team.id}>
            <header className={`team-overview-header${isOpen ? ' is-expanded' : ''}`}>
              <button type="button" className="team-disclosure" aria-expanded={isOpen} onClick={() => setExpanded(value => isOpen ? value.filter(id => id !== team.id) : [...value, team.id])}>{isOpen ? <ChevronDown size={19}/> : <ChevronRight size={19}/>}<span><strong>{team.name}</strong><small>{projects.length} 個專案 · {team.owner}</small></span></button>
              <div className="team-row-actions"><button className="icon-control" aria-label={`${team.name}更多選項`} aria-expanded={menu === teamMenu} onClick={event => { event.stopPropagation(); setMenu(menu === teamMenu ? undefined : teamMenu); }}><MoreHorizontal size={20}/></button>
                {menu === teamMenu && <div className="team-menu"><button onClick={() => { setDialog({ kind: 'editTeam', team }); setMenu(undefined); }}>重新命名</button><button className="team-menu-danger" onClick={() => { setDialog({ kind: 'deleteTeam', team }); setMenu(undefined); }}>刪除團隊</button></div>}
              </div>
            </header>
            {isOpen && <ul className={`team-overview-projects${list ? ' team-overview-projects-list' : ' team-overview-projects-grid'}`}>{projects.length ? projects.map(project => <li className="team-overview-project" key={project.id}>
              <Link className="team-project-main" to={ROUTES.projectBoards(project.id)}><strong>{project.name}</strong><small>{project.description || '尚無專案簡述'}</small><span className="team-result-badges"><span className="privacy-badge">{project.privacy === 'Private' ? '私人' : '公開'}</span>{project.priority && <span className={`privacy-badge priority-badge priority-${project.priority}`}>{project.priority === 'high' ? '高優先' : project.priority === 'medium' ? '中優先' : '低優先'}</span>}</span></Link>
              <div className="team-row-actions" onClick={event => event.stopPropagation()}><button className="icon-control" aria-label={`${project.name}更多選項`} aria-expanded={menu === project.id} onClick={() => setMenu(menu === project.id ? undefined : project.id)}><MoreHorizontal size={20}/></button>
                {menu === project.id && <div className="team-menu"><button onClick={() => { navigate(ROUTES.projectMembers(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>成員管理</button><button onClick={() => { navigate(ROUTES.projectEdit(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>專案編輯</button><button className="team-menu-danger" onClick={() => { setDialog({ kind: 'deleteProject', project }); setMenu(undefined); }}>刪除專案</button></div>}
              </div>
            </li>) : <li className="team-overview-empty">{query ? '沒有符合搜尋條件的專案。' : '此團隊目前沒有專案。'}</li>}</ul>}
          </li>;
        })}
        {(() => {
          const unassigned = owner || teamId ? [] : data.projects.filter(project => !data.teams.some(team => team.id === project.teamId))
            .filter(project => !query || `未歸屬團隊 ${project.name} ${project.description}`.toLocaleLowerCase().includes(query))
            .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt);
          if (!unassigned.length) return null;
          return <li className="panel team-overview-unassigned" key="unassigned">
            <header><div><strong>未歸屬團隊</strong><small>{unassigned.length} 個專案</small></div></header>
            <ul className={`team-overview-projects${list ? ' team-overview-projects-list' : ' team-overview-projects-grid'}`}>{unassigned.map(project => <li className="team-overview-project" key={project.id}>
              <Link className="team-project-main" to={ROUTES.projectBoards(project.id)}><strong>{project.name}</strong><small>{project.description || '尚無專案簡述'}</small></Link>
              <div className="team-row-actions"><button className="icon-control" aria-label={`${project.name}更多選項`} aria-expanded={menu === project.id} onClick={() => setMenu(menu === project.id ? undefined : project.id)}><MoreHorizontal size={20}/></button>
                {menu === project.id && <div className="team-menu"><button onClick={() => { navigate(ROUTES.projectMembers(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>成員管理</button><button onClick={() => { navigate(ROUTES.projectEdit(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>專案編輯</button><button className="team-menu-danger" onClick={() => { setDialog({ kind: 'deleteProject', project }); setMenu(undefined); }}>刪除專案</button></div>}
              </div>
            </li>)}</ul>
          </li>;
        })()}
      </ul> : <p className="panel">沒有符合條件的團隊。</p>}
    </section>
    {dialog && <TeamDialog title={dialog.kind === 'team' ? '建立新團隊' : dialog.kind === 'project' ? '建立新專案' : dialog.kind === 'editTeam' ? '重新命名團隊' : dialog.kind === 'deleteTeam' ? '刪除團隊' : '刪除專案'} action={dialog.kind.startsWith('delete') ? '確認刪除' : dialog.kind === 'team' || dialog.kind === 'project' ? '建立' : '儲存'} danger={dialog.kind.startsWith('delete')} disabled={dialog.kind === 'project' && !data.teams.length} onClose={() => setDialog(null)} onSubmit={save}>
      {dialog.kind === 'deleteTeam' ? <p>刪除「{dialog.team.name}」會一併刪除所屬專案。</p> : dialog.kind === 'deleteProject' ? <p>確定要刪除「{dialog.project.name}」？</p> : <>
        {dialog.kind === 'project' && <label>團隊名稱<select className="field-control" name="teamId" required defaultValue=""><option value="" disabled>選擇團隊</option>{data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>}
        {dialog.kind === 'project' && <label>專案擁有者（選填）<select className="field-control" name="ownerEmail" defaultValue=""><option value="">尚未指派</option>{data.teams.flatMap(team => team.members.map(member => <option key={`${team.id}:${member.email}`} value={member.email}>{team.name} · {member.name || member.email}</option>))}</select></label>}
        <label>{dialog.kind === 'team' || dialog.kind === 'editTeam' ? '團隊名稱' : '專案名稱'}<input className="field-control" name="name" required maxLength={80} defaultValue={dialog.kind === 'editTeam' ? dialog.team.name : ''}/></label>
        {dialog.kind === 'team' && <section className="team-create-invites" aria-label="新增團隊成員">
          <h3>新增團隊成員</h3><p className="notice">新增的 Email 會列入本次邀請預覽；目前尚未連接後端，尚不會送出邀請。</p>
          <MemberQueue emails={inviteEmails} setEmails={setInviteEmails} addLabel="新增成員" />
        </section>}
        {dialog.kind === 'project' && <label>專案簡述（非必填）<textarea className="field-control team-textarea" name="description" maxLength={400}/></label>}
      </>}
    </TeamDialog>}
  </div>;
}
