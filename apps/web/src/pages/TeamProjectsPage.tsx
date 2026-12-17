import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, MoreHorizontal } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import TeamDialog from '../features/teams/TeamDialog';
import { mutateProject, type Project } from '../features/teams/teamStore';
import { useTeamData } from '../features/teams/useTeamData';
import { getRegisteredAccountDetails } from '../features/profile/api/registrationApi';
import { ROUTES, type TeamProjectsListState, type TeamRouteState } from '../app/routes';

const pageSize = 5;
const sortProjects = (a: Project, b: Project, sort: string) =>
  sort === 'oldest' ? a.createdAt - b.createdAt
    : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant')
      : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant')
        : b.createdAt - a.createdAt;
const normalizeEmail = (email: string | undefined) => email?.trim().toLocaleLowerCase() ?? '';

export default function TeamProjectsPage() {
  const { teamId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = location.state as TeamRouteState | null;
  const initial = routeState?.teamProjects?.teamId === teamId ? routeState.teamProjects : undefined;
  const {data,loading,error}=useTeamData();
  const [query, setQuery] = useState(initial?.query ?? '');
  const [privacy, setPrivacy] = useState(initial?.privacy ?? 'all');
  const [owner, setOwner] = useState(initial?.owner ?? '');
  const [sort, setSort] = useState(initial?.sort ?? 'newest');
  const [list, setList] = useState(initial?.list ?? true);
  const [page, setPage] = useState(initial?.page ?? 1);
  const [menu, setMenu] = useState<string>();
  const activeActions = useRef<HTMLDivElement>(null);
  const [deleteProject, setDeleteProject] = useState<Project | null>(null);
  const team = data.teams.find(item => item.id === teamId);
  const account = getRegisteredAccountDetails();
  const email = normalizeEmail(account?.email ?? undefined);
  const teamMember = team?.members.find(member => normalizeEmail(member.email) === email);
  const teamOwner = Boolean(team && ((email && normalizeEmail(team.ownerEmail) === email) ||
    teamMember?.role === '擁有者'));

  const allProjects = useMemo(() => data.projects.filter(project => project.teamId === teamId)
    .sort((a, b) => sortProjects(a, b, sort)), [data.projects, sort, teamId]);

  function accessFor(project: Project) {
    return {canManage:project.canManage===true,canView:true};
  }

  const visibleProjects = allProjects.filter(project => {
    const access = accessFor(project);
    const ownerValue = project.ownerEmail ? normalizeEmail(project.ownerEmail) : '__unassigned';
    return access.canView &&
      (!query.trim() || `${project.name} ${project.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) &&
      (privacy === 'all' || (project.privacy ?? 'Public') === privacy) &&
      (!owner || ownerValue === owner);
  });
  const totalPages = Math.max(1, Math.ceil(visibleProjects.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageProjects = visibleProjects.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const activeMenu = pageProjects.some(project => project.id === menu && project.canManage) ? menu : undefined;
  const ownerOptions = [...new Set(allProjects.filter(project => accessFor(project).canView).map(project => project.ownerEmail ? normalizeEmail(project.ownerEmail) : '__unassigned'))];

  useEffect(() => {
    if (page !== currentPage) setPage(currentPage);
  }, [currentPage, page]);

  useEffect(() => { setMenu(undefined); }, [location.key, currentPage]);
  useEffect(() => {
    if (menu && !activeMenu) setMenu(undefined);
  }, [menu, activeMenu]);

  useEffect(() => {
    if (!activeMenu) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !activeActions.current?.contains(event.target)) setMenu(undefined);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !activeActions.current) return;
      activeActions.current.querySelector('button')?.focus();
      setMenu(undefined);
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [activeMenu]);

  function listState(): TeamProjectsListState {
    return { teamId, query, privacy, owner, sort, list, page: currentPage };
  }

  const returnOverview = () => {
    const overview = routeState?.teamOverview;
    navigate({ pathname: ROUTES.teams, search: overview?.search ?? '' }, {
      state: overview ? { teamOverview: overview } satisfies TeamRouteState : null,
    });
  };

  function navigateProject(path: string) {
    navigate(path, { state: { ...routeState, teamProjects: listState() } satisfies TeamRouteState });
    setMenu(undefined);
  }

  async function removeProject() {
    if (!deleteProject) return;
    await mutateProject(`/api/projects/${encodeURIComponent(deleteProject.id)}`,'DELETE');
    setDeleteProject(null);
    setMenu(undefined);
  }

  if (!team && (loading||error)) return <div className="page-container"><p role="status">{error||'正在載入團隊…'}</p></div>;
  if (!team) return <div className="page-container">
    <p className="panel">找不到此團隊。</p>
    <Link className="team-secondary" to={ROUTES.teams}>返回團隊管理</Link>
  </div>;

  const myRole = teamOwner ? '擁有者' : teamMember?.role;
  const ownerLabel = (project: Project) => {
    if (!project.ownerEmail) return '沿用團隊管理權限';
    const member = team.members.find(item => normalizeEmail(item.email) === normalizeEmail(project.ownerEmail));
    return member?.name || project.ownerEmail;
  };
  const projectsRouteState: TeamRouteState = { ...routeState, teamProjects: listState() };

  return <div className="page-container">
    <button type="button" className="project-board-back" onClick={returnOverview}>
      <ArrowLeft size={16} aria-hidden="true" />返回團隊管理
    </button>
    <nav className="team-breadcrumb" aria-label="麵包屑導覽">
      <Link to={{ pathname: ROUTES.teams, search: routeState?.teamOverview?.search ?? '' }} state={routeState?.teamOverview ? { teamOverview: routeState.teamOverview } : null}>團隊管理</Link>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{team.name} 的專案</span>
    </nav>
    <header className="team-projects-heading">
      <div><h1>{team.name} 的專案</h1><p>共 {allProjects.length} 個專案{team.members.length ? ` · ${team.members.length} 位成員` : ''}{myRole ? ` · 你的團隊角色：${myRole}` : ''}</p></div>
      <Link className="team-secondary" to={{ pathname: ROUTES.teams, search: routeState?.teamOverview?.search ?? '' }} state={routeState?.teamOverview ? { teamOverview: routeState.teamOverview } : null}>團隊管理</Link>
    </header>

    <div className="team-toolbar team-filters team-projects-filters">
      <input className="field-control team-project-search" type="search" aria-label="搜尋專案名稱或描述" placeholder="搜尋專案名稱或描述" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} />
      <select className="field-control" aria-label="公開範圍" value={privacy} onChange={event => { setPrivacy(event.target.value); setPage(1); }}>
        <option value="all">所有公開範圍</option><option value="Public">公開</option><option value="Private">私人</option>
      </select>
      <select className="field-control" aria-label="擁有者" value={owner} onChange={event => { setOwner(event.target.value); setPage(1); }}>
        <option value="">所有擁有者</option>
        {ownerOptions.map(value => <option key={value} value={value}>{value === '__unassigned' ? '沿用團隊管理權限' : team.members.find(member => normalizeEmail(member.email) === value)?.name || value}</option>)}
      </select>
      <select className="field-control" aria-label="排序" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
        <option value="newest">日期新到舊</option><option value="oldest">日期舊到新</option>
        <option value="az">名稱 A–Z</option><option value="za">名稱 Z–A</option>
      </select>
      <BoardViewToggle list={list} onChange={value => { setList(value); setPage(1); }} label="專案檢視方式" />
    </div>

    {pageProjects.length ? <ul className={`panel team-overview-projects team-projects-results${list ? ' team-overview-projects-list' : ' team-overview-projects-grid'}`}>
      {pageProjects.map(project => {
        const { canManage } = accessFor(project);
        const updated = project.createdAt > 1_000_000_000_000 ? new Date(project.createdAt).toLocaleDateString('zh-TW') : '';
        return <li className={`team-overview-project${canManage ? ' has-actions' : ''}`} key={project.id}>
          <Link className="team-project-main" to={ROUTES.projectBoards(project.id)} state={projectsRouteState}>
            <span className="team-project-identity"><strong>{project.name}</strong>
            <span className="team-result-badges"><span className="privacy-badge">{project.privacy === 'Private' ? '私人' : '公開'}</span>{project.priority && <span className={`privacy-badge priority-badge priority-${project.priority}`}>{project.priority === 'high' ? '高優先' : project.priority === 'medium' ? '中優先' : '低優先'}</span>}</span></span>
            <span className="team-project-description">{project.description || '尚無專案簡述'}</span>
          </Link>
          <div className="team-project-row-meta"><small className="team-project-owner">{ownerLabel(project)}</small>{updated && <small className="team-project-created">建立於 {updated}</small>}</div>
          {canManage && <div className="team-row-actions" ref={menu === project.id ? activeActions : undefined}>
            <button type="button" className="icon-control" aria-label={`${project.name}更多選項`} aria-expanded={menu === project.id} onClick={() => setMenu(menu === project.id ? undefined : project.id)}><MoreHorizontal size={20} aria-hidden="true" /></button>
            {menu === project.id && <div className="team-menu">
              {project.canManageMembers && <button type="button" onClick={() => navigateProject(ROUTES.projectMembers(project.id))}>成員管理</button>}
              <button type="button" onClick={() => navigateProject(ROUTES.projectEdit(project.id))}>專案編輯</button>
              <button type="button" className="team-menu-danger" onClick={() => { setDeleteProject(project); setMenu(undefined); }}>刪除專案</button>
            </div>}
          </div>}
        </li>;
      })}
    </ul> : <p className="panel team-projects-empty">{allProjects.length ? '沒有符合目前搜尋與篩選條件的專案。' : '此團隊目前沒有專案。'}</p>}

    <footer className="team-pagination">
      <span>{visibleProjects.length ? `顯示 ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, visibleProjects.length)}，共 ${visibleProjects.length} 個專案` : '共 0 個符合條件的專案'}</span>
      {visibleProjects.length > pageSize && <nav aria-label="專案分頁" className="team-pagination-controls">
        <button type="button" className="team-secondary" disabled={currentPage === 1} onClick={() => setPage(value => Math.max(1, value - 1))}>上一頁</button>
        {Array.from({ length: totalPages }, (_, index) => index + 1).map(pageNumber => <button type="button" key={pageNumber} className={`team-page-number${pageNumber === currentPage ? ' is-current' : ''}`} aria-current={pageNumber === currentPage ? 'page' : undefined} onClick={() => setPage(pageNumber)}>{pageNumber}</button>)}
        <button type="button" className="team-secondary" disabled={currentPage === totalPages} onClick={() => setPage(value => Math.min(totalPages, value + 1))}>下一頁</button>
      </nav>}
    </footer>

    {deleteProject && <TeamDialog title="刪除專案" action="確認刪除" danger onClose={() => setDeleteProject(null)} onSubmit={removeProject}>
      <p>確定要刪除「{deleteProject.name}」？</p>
    </TeamDialog>}
  </div>;
}
