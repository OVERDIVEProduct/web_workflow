import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { MoreHorizontal, ChevronDown, ChevronRight } from 'lucide-react';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog, { MemberQueue } from '../features/teams/TeamDialog';
import { hasLegacyProjectsForTeam, mutateTeam, mutateProject, type Team, type Project } from '../features/teams/teamStore';
import { ROUTES, type TeamRouteState, type TeamOverviewState } from '../app/routes';
import { useTeamData } from '../features/teams/useTeamData';
import TeamMembersDialog from '../features/teams/TeamMembersDialog';

type Dialog = { kind: 'team' | 'project' } | { kind: 'editTeam' | 'deleteTeam'; team: Team } | { kind: 'deleteProject'; project: Project };
const normalizeEmail = (email: string | undefined) => email?.trim().toLocaleLowerCase() ?? '';

export default function TeamsPage() {
  const location = useLocation();
  const routeState = (location.state as TeamRouteState | null)?.teamOverview;
  const {data,loading,error}=useTeamData();
  const [memberTeamId,setMemberTeamId]=useState<string>();
  const [inviteError,setInviteError]=useState('');
  const [inviteBusy,setInviteBusy]=useState(false);
  const memberTeam=data.teams.find(t=>t.id===memberTeamId&&t.canManage);
  const [expanded, setExpanded] = useState<string[]>(() => routeState?.expanded ?? []);
  const [teamId, setTeamId] = useState(() => routeState?.teamId ?? '');
  const [sort, setSort] = useState(() => routeState?.sort ?? 'newest');
  const [owner, setOwner] = useState(() => routeState?.owner ?? '');
  const [list, setList] = useState(() => routeState?.list ?? true);
  const [inviteEmails, setInviteEmails] = useState<string[]>([]);
  const [selectedProjectTeam,setSelectedProjectTeam]=useState('');
  const [selectedOwner,setSelectedOwner]=useState('');
  const [params] = useSearchParams();
  const query = params.get('q')?.trim().toLocaleLowerCase() ?? '';
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<string>();
  const projectMenu = useRef<HTMLDivElement>(null);
  const activeProjectMenu = data.projects.some(project => project.id === menu && project.canManage) ? menu : undefined;
  useEffect(() => {
    if (!activeProjectMenu) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (event.target instanceof Node && !projectMenu.current?.contains(event.target)) setMenu(undefined);
    }
    document.addEventListener('pointerdown', closeOnOutsideClick, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick, true);
  }, [activeProjectMenu]);
  const navigate = useNavigate();
  const overviewState: TeamOverviewState = { search: location.search, teamId, sort, owner, list, expanded };
  const owners = [...new Set(data.teams.map(team => team.owner))];
  const teams = useMemo(() => data.teams.filter(team => (!teamId || team.id === teamId) && (!owner || team.owner === owner) &&
    (!query || team.name.toLocaleLowerCase().includes(query) || data.projects.some(project => project.teamId === team.id && `${project.name} ${project.description}`.toLocaleLowerCase().includes(query))))
    .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt), [data, owner, query, sort, teamId]);
  const hasUnassignedProjects = data.projects.some(project => !data.teams.some(team => team.id === project.teamId) && (!query || `外部協作專案 ${project.name} ${project.description}`.toLocaleLowerCase().includes(query)) && !owner && !teamId);

  async function save(form: FormData) {
    if (!dialog) return;
    const name = String(form.get('name') ?? '').trim();
    if (!name && !dialog.kind.startsWith('delete')) throw new Error('請輸入名稱。');
    if (dialog.kind === 'team') {
      await mutateTeam('/api/teams','POST',{name,invitations:inviteEmails.map(email=>({email,role:'檢視者',duration:String(form.get('duration')??'7d')}))});
      setDialog(null);setMenu(undefined);return;
    } else if (dialog.kind === 'project') {
      const teamId = String(form.get('teamId') ?? '');
      const ownerEmail = String(form.get('ownerEmail') ?? '') || undefined;
      if (ownerEmail && !data.teams.find(team => team.id === teamId)?.members.some(member => member.email === ownerEmail)) throw new Error('專案擁有者必須是所屬團隊成員。');
      await mutateProject('/api/projects','POST',{teamId,name,description:String(form.get('description')??'').trim(),ownerEmail,priority:null,privacy:'Public'});
    } else if (dialog.kind === 'editTeam') {
      await mutateTeam(`/api/teams/${encodeURIComponent(dialog.team.id)}`,'PATCH',{name});
      setDialog(null);setMenu(undefined);return;
    } else if (dialog.kind === 'deleteTeam') {
      if(hasLegacyProjectsForTeam(dialog.team.id))throw Error('此團隊可能仍有舊本機專案，請先備份並確認資料歸屬。');
      await mutateTeam(`/api/teams/${encodeURIComponent(dialog.team.id)}`,'DELETE');
      setDialog(null);setMenu(undefined);return;
    } else if (dialog.kind === 'deleteProject') {
      await mutateProject(`/api/projects/${encodeURIComponent(dialog.project.id)}`,'DELETE');
    }
    setDialog(null); setMenu(undefined);
  }

  async function respond(id:string,action:'accept'|'reject'){
    setInviteBusy(true);setInviteError('');try{await mutateTeam(`/api/team-invitations/${encodeURIComponent(id)}/${action}`,'POST');}catch(e){setInviteError(e instanceof Error?e.message:'操作失敗。');}finally{setInviteBusy(false);}
  }
  return <div className="page-container">
    <PageTitle title="團隊管理" subtitle="管理團隊與所屬專案。" actions={<div className="team-toolbar"><button className="team-secondary" onClick={() => {setSelectedProjectTeam('');setSelectedOwner('');setDialog({ kind: 'project' });}}>新增專案</button><button className="primary-button" onClick={() => { setInviteEmails([]); setDialog({ kind: 'team' }); }}>新增團隊</button></div>} />
    <p className="notice team-preview-note">團隊與專案資料儲存在伺服器；舊本機資料保留，尚未移轉。</p>
    {loading&&<p role="status" className="notice">正在載入團隊…</p>}{error&&<p role="alert" className="notice">{error}</p>}
    {!!data.invitations?.length&&<section className="panel"><h3>團隊邀請</h3>{data.invitations.map(i=><div className="team-toolbar" key={i.id}><span>{i.teamName} · {i.role} · {i.expiresAt ? new Date(i.expiresAt).toLocaleString('zh-TW') : '永久有效'}</span><button className="team-secondary" disabled={inviteBusy||!(i.canAccept??i.emailVerified)} onClick={()=>void respond(i.id,'accept')}>接受</button><button className="team-secondary" disabled={inviteBusy} onClick={()=>void respond(i.id,'reject')}>拒絕</button>{!(i.canAccept??i.emailVerified)&&<small>接受前須完成會員 Email 驗證。</small>}</div>)}{inviteError&&<p role="alert">{inviteError}</p>}</section>}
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
        <BoardViewToggle list={list} onChange={setList} label="團隊檢視方式" />
      </div>
      {teams.length || hasUnassignedProjects ? <ul className={`team-overview-list${list ? ' team-overview-list-rows' : ''}`}>
        {teams.map(team => {
          const teamMatchesQuery = team.name.toLocaleLowerCase().includes(query);
          const allTeamProjects = data.projects.filter(project => data.teams.some(item => item.id === project.teamId) && project.teamId === team.id)
            .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt);
          const projects = allTeamProjects.filter(project => !query || teamMatchesQuery || `${project.name} ${project.description}`.toLocaleLowerCase().includes(query));
          const isOpen = expanded.includes(team.id);
          const teamMenu = `team-${team.id}`;
          const projectOwnerLabel = (project: Project) => {
            if (!project.ownerEmail) return '沿用團隊管理權限';
            const member = team.members.find(item => normalizeEmail(item.email) === normalizeEmail(project.ownerEmail));
            return member?.name || project.ownerEmail;
          };
          return <li className="panel team-overview-group" key={team.id}>
            <header className={`team-overview-header${isOpen ? ' is-expanded' : ''}`} onClick={() => setExpanded(value => isOpen ? value.filter(id => id !== team.id) : [...value, team.id])}>
              <button type="button" className="team-disclosure" aria-expanded={isOpen}>{isOpen ? <ChevronDown size={19}/> : <ChevronRight size={19}/>}<span><strong>{team.name}</strong><small>{projects.length} 個專案 · {team.owner}</small></span></button>
              {team.canManage&&<div className="team-row-actions" onClick={event => event.stopPropagation()}><button className="icon-control" aria-label={`${team.name}更多選項`} aria-expanded={menu === teamMenu} onClick={event => { event.stopPropagation(); setMenu(menu === teamMenu ? undefined : teamMenu); }}><MoreHorizontal size={20}/></button>
                {menu === teamMenu && <div className="team-menu"><button onClick={()=>{setMemberTeamId(team.id);setMenu(undefined);}}>成員管理</button><button onClick={() => { setDialog({ kind: 'editTeam', team }); setMenu(undefined); }}>重新命名</button>{team.canDelete&&<button className="team-menu-danger" onClick={() => { setDialog({ kind: 'deleteTeam', team }); setMenu(undefined); }}>刪除團隊</button>}</div>}
              </div>}
            </header>
            {isOpen && <><ul className={`team-overview-projects${list ? ' team-overview-projects-list' : ' team-overview-projects-grid'}`}>{projects.length ? projects.slice(0, 5).map(project => {
              const created = project.createdAt > 1_000_000_000_000 ? new Date(project.createdAt).toLocaleDateString('zh-TW') : '';
              return <li className="team-overview-project" key={project.id}>
              <Link className="team-project-main" to={ROUTES.projectBoards(project.id)}>
                <span className="team-project-identity"><strong>{project.name}</strong>
                <span className="team-result-badges"><span className="privacy-badge">{project.privacy === 'Private' ? '私人' : '公開'}</span>{project.priority && <span className={`privacy-badge priority-badge priority-${project.priority}`}>{project.priority === 'high' ? '高優先' : project.priority === 'medium' ? '中優先' : '低優先'}</span>}</span></span>
                <span className="team-project-description">{project.description || '尚無專案簡述'}</span>
              </Link>
              <div className="team-project-row-meta"><small className="team-project-owner">{projectOwnerLabel(project)}</small>{created && <small className="team-project-created">建立於 {created}</small>}</div>
              {project.canManage&&<div className="team-row-actions" ref={menu === project.id ? projectMenu : undefined} onClick={event => event.stopPropagation()}><button className="icon-control" aria-label={`${project.name}更多選項`} aria-expanded={menu === project.id} onClick={() => setMenu(menu === project.id ? undefined : project.id)}><MoreHorizontal size={20}/></button>
                {menu === project.id && <div className="team-menu">{project.canManageMembers&&<button onClick={() => { navigate(ROUTES.projectMembers(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>成員管理</button>}<button onClick={() => { navigate(ROUTES.projectEdit(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>專案編輯</button><button className="team-menu-danger" onClick={() => { setDialog({ kind: 'deleteProject', project }); setMenu(undefined); }}>刪除專案</button></div>}
              </div>}
            </li>;
            }) : <li className="team-overview-empty">{query ? '沒有符合搜尋條件的專案。' : '此團隊目前沒有專案。'}</li>}</ul>
            {allTeamProjects.length > 5 && <Link className="team-view-all-projects" to={ROUTES.teamProjects(team.id)} state={{ teamOverview: overviewState }}>查看全部 {allTeamProjects.length} 個專案</Link>}
            </>}
          </li>;
        })}
        {(() => {
          const unassigned = owner || teamId ? [] : data.projects.filter(project => !data.teams.some(team => team.id === project.teamId))
            .filter(project => !query || `外部協作專案 ${project.name} ${project.description}`.toLocaleLowerCase().includes(query))
            .sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant') : b.createdAt - a.createdAt);
          if (!unassigned.length) return null;
          return <li className="panel team-overview-unassigned" key="unassigned">
            <header><div><strong>外部協作專案</strong><small>{unassigned.length} 個專案</small></div></header>
            <ul className={`team-overview-projects${list ? ' team-overview-projects-list' : ' team-overview-projects-grid'}`}>{unassigned.map(project => <li className="team-overview-project" key={project.id}>
              <Link className="team-project-main" to={ROUTES.projectBoards(project.id)}><strong>{project.name}</strong><small>{project.description || '尚無專案簡述'}</small></Link>
              {project.canManage&&<div className="team-row-actions" ref={menu === project.id ? projectMenu : undefined}><button className="icon-control" aria-label={`${project.name}更多選項`} aria-expanded={menu === project.id} onClick={() => setMenu(menu === project.id ? undefined : project.id)}><MoreHorizontal size={20}/></button>
                {menu === project.id && <div className="team-menu">{project.canManageMembers&&<button onClick={() => { navigate(ROUTES.projectMembers(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>成員管理</button>}<button onClick={() => { navigate(ROUTES.projectEdit(project.id), { state: { teamOverview: overviewState } }); setMenu(undefined); }}>專案編輯</button><button className="team-menu-danger" onClick={() => { setDialog({ kind: 'deleteProject', project }); setMenu(undefined); }}>刪除專案</button></div>}
              </div>}
            </li>)}</ul>
          </li>;
        })()}
      </ul> : <p className="panel">沒有符合條件的團隊。</p>}
    </section>
    {memberTeam&&<TeamMembersDialog team={memberTeam} onClose={()=>setMemberTeamId(undefined)}/>}
    {dialog && <TeamDialog title={dialog.kind === 'team' ? '建立新團隊' : dialog.kind === 'project' ? '建立新專案' : dialog.kind === 'editTeam' ? '重新命名團隊' : dialog.kind === 'deleteTeam' ? '刪除團隊' : '刪除專案'} action={dialog.kind.startsWith('delete') ? '確認刪除' : dialog.kind === 'team' || dialog.kind === 'project' ? '建立' : '儲存'} danger={dialog.kind.startsWith('delete')} disabled={dialog.kind === 'project' && !data.teams.length} onClose={() => setDialog(null)} onSubmit={save}>
      {dialog.kind === 'deleteTeam' ? <p>確定刪除「{dialog.team.name}」？仍有所屬專案時禁止刪除。</p> : dialog.kind === 'deleteProject' ? <p>確定要刪除「{dialog.project.name}」？</p> : <>
        {dialog.kind === 'project' && <label>團隊名稱<select className="field-control" name="teamId" required value={selectedProjectTeam} onChange={e=>{setSelectedProjectTeam(e.target.value);setSelectedOwner('');}}><option value="" disabled>選擇團隊</option>{data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>}
        {dialog.kind === 'project' && <label>專案擁有者（選填）<select className="field-control" name="ownerEmail" value={selectedOwner} onChange={e=>setSelectedOwner(e.target.value)}><option value="">沿用團隊管理權限（預設）</option>{(data.teams.find(t=>t.id===selectedProjectTeam)?.members??[]).map(member => <option key={member.userId??member.email} value={member.email}>{member.name || member.email}</option>)}</select></label>}
        <label>{dialog.kind === 'team' || dialog.kind === 'editTeam' ? '團隊名稱' : '專案名稱'}<input className="field-control" name="name" required maxLength={80} defaultValue={dialog.kind === 'editTeam' ? dialog.team.name : ''}/></label>
        {dialog.kind === 'team' && <section className="team-create-invites" aria-label="新增團隊成員">
          <h3>新增團隊成員</h3><p className="notice">建立團隊後送出站內邀請，初始角色為檢視者；受邀會員須完成 Email 驗證後接受。</p>
          <label>邀請有效期限<select className="field-control" name="duration" defaultValue="7d">{[['24h','24 小時'],['3d','3 天'],['7d','7 天'],['30d','30 天'],['forever','永久有效']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <MemberQueue emails={inviteEmails} setEmails={setInviteEmails} addLabel="新增成員" />
        </section>}
        {dialog.kind === 'project' && <label>專案簡述（非必填）<textarea className="field-control team-textarea" name="description" maxLength={400}/></label>}
      </>}
    </TeamDialog>}
  </div>;
}
