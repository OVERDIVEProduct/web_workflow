import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import FloatingMenu from '../components/ui/FloatingMenu';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import TeamDialog from '../features/teams/TeamDialog';
import TeamRoleBadge from '../features/teams/TeamRoleBadge';
import { mutateProject, type Project } from '../features/teams/teamStore';
import { useTeamData } from '../features/teams/useTeamData';
import { ROUTES, type TeamProjectsListState, type TeamRouteState } from '../app/routes';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

const pageSize = 5;
const sortProjects = (a: Project, b: Project, sort: string) =>
  sort === 'oldest' ? a.createdAt - b.createdAt
    : sort === 'az' ? a.name.localeCompare(b.name, 'zh-Hant')
      : sort === 'za' ? b.name.localeCompare(a.name, 'zh-Hant')
        : b.createdAt - a.createdAt;
const normalizeEmail = (email: string | undefined) => email?.trim().toLocaleLowerCase() ?? '';

export default function TeamProjectsPage() {
  const { language } = usePreferences();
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
  const [deleteProjectId, setDeleteProjectId] = useState<string | null>(null);
  const team = data.teams.find(item => item.id === teamId);

  const allProjects = useMemo(() => data.projects.filter(project => project.teamId === teamId)
    .sort((a, b) => sortProjects(a, b, sort)), [data.projects, sort, teamId]);
  const deleteProject = allProjects.find(project => project.id === deleteProjectId && project.canDelete === true);
  useEffect(() => {
    if (deleteProjectId && !deleteProject) setDeleteProjectId(null);
  }, [deleteProjectId, deleteProject]);

  function accessFor(project: Project) {
    return {canManage:project.canManage===true,canView:true};
  }

  const visibleProjects = allProjects.filter(project => {
    const access = accessFor(project);
    const ownerValue = project.ownerEmail ? normalizeEmail(project.ownerEmail) : '__unassigned';
    return access.canView &&
      (!query.trim() || `${project.name} ${project.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) &&
      (privacy === 'all' || (project.privacy ?? 'Private') === privacy) &&
      (!owner || ownerValue === owner);
  });
  const totalPages = Math.max(1, Math.ceil(visibleProjects.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageProjects = visibleProjects.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const ownerOptions = [...new Set(allProjects.filter(project => accessFor(project).canView).map(project => project.ownerEmail ? normalizeEmail(project.ownerEmail) : '__unassigned'))];

  useEffect(() => {
    if (page !== currentPage) setPage(currentPage);
  }, [currentPage, page]);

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
  }

  async function removeProject() {
    if (!deleteProject) return;
    await mutateProject(`/api/projects/${encodeURIComponent(deleteProject.id)}`,'DELETE');
    setDeleteProjectId(null);
  }

  if (!team && (loading||error)) return <div className="page-container"><p role="status">{error||t(language, 'loadingTeams')}</p></div>;
  if (!team) return <div className="page-container">
    <p className="panel">{t(language, 'teamNotFound')}</p>
    <Link className="team-secondary" to={ROUTES.teams}>{t(language, 'backToTeamManagement')}</Link>
  </div>;

  const ownerLabel = (project: Project) => {
    if (!project.ownerEmail) return t(language, 'inheritTeamManagement');
    const member = team.members.find(item => normalizeEmail(item.email) === normalizeEmail(project.ownerEmail));
    return member?.name || project.ownerEmail;
  };
  const projectsRouteState: TeamRouteState = { ...routeState, teamProjects: listState() };

  return <div className="page-container">
    <button type="button" className="project-board-back" onClick={returnOverview}>
      <ArrowLeft size={16} aria-hidden="true" />{t(language, 'backToTeamManagement')}
    </button>
    <nav className="team-breadcrumb" aria-label={t(language, 'breadcrumb')}>
      <Link to={{ pathname: ROUTES.teams, search: routeState?.teamOverview?.search ?? '' }} state={routeState?.teamOverview ? { teamOverview: routeState.teamOverview } : null}>{t(language, 'teamManagement')}</Link>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{t(language, 'teamProjectsTitle', { name: team.name })}</span>
    </nav>
    <header className="team-projects-heading">
      <div><h1>{t(language, 'teamProjectsTitle', { name: team.name })}</h1><p>{t(language, 'teamProjectSummary', { projects: allProjects.length })}{team.members.length ? ` · ${t(language, 'teamMemberCount', { count: team.members.length })}` : ''}{team.accessRole ? ` · ${t(language, 'yourRole', { scope: t(language, 'team'), role: t(language, team.accessRole === '擁有者' ? 'roleOwner' : team.accessRole === '編輯者' ? 'roleEditor' : 'roleViewer') })}` : ''}</p></div>
      <Link className="team-secondary" to={{ pathname: ROUTES.teams, search: routeState?.teamOverview?.search ?? '' }} state={routeState?.teamOverview ? { teamOverview: routeState.teamOverview } : null}>{t(language, 'teamManagement')}</Link>
    </header>

    <div className="team-toolbar team-filters team-projects-filters">
      <input className="field-control team-project-search" type="search" aria-label={t(language, 'searchProjectNameOrDescription')} placeholder={t(language, 'searchProjectNameOrDescription')} value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} />
      <select className="field-control" aria-label={t(language, 'visibilityScope')} value={privacy} onChange={event => { setPrivacy(event.target.value); setPage(1); }}>
        <option value="all">{t(language, 'allVisibilityScopes')}</option><option value="Public">{t(language, 'public')}</option><option value="Private">{t(language, 'private')}</option>
      </select>
      <select className="field-control" aria-label={t(language, 'owner')} value={owner} onChange={event => { setOwner(event.target.value); setPage(1); }}>
        <option value="">{t(language, 'allOwners')}</option>
        {ownerOptions.map(value => <option key={value} value={value}>{value === '__unassigned' ? t(language, 'inheritTeamManagement') : team.members.find(member => normalizeEmail(member.email) === value)?.name || value}</option>)}
      </select>
      <select className="field-control" aria-label={t(language, 'sort')} value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
        <option value="newest">{t(language, 'sortNewest')}</option><option value="oldest">{t(language, 'sortOldest')}</option>
        <option value="az">{t(language, 'sortAZ')}</option><option value="za">{t(language, 'sortZA')}</option>
      </select>
      <BoardViewToggle list={list} onChange={value => { setList(value); setPage(1); }} label={t(language, 'projectView')} />
    </div>

    {pageProjects.length ? <ul className={`panel team-overview-projects team-projects-results ${list ? 'team-project-rows' : 'team-overview-projects-grid'}`}>
      {pageProjects.map(project => {
        const { canManage } = accessFor(project);
        const updated = project.createdAt > 1_000_000_000_000 ? new Date(project.createdAt).toLocaleDateString('zh-TW') : '';
        return <li className="team-overview-project" key={project.id}>
          <Link className="team-project-main" to={ROUTES.projectBoards(project.id)} state={projectsRouteState}>
            <span className="team-project-identity"><strong>{project.name}</strong>
            {(project.privacy === 'Public' || project.priority) && <span className="team-result-badges">{project.privacy === 'Public' && <span className="visibility-badge" data-privacy="Public">{t(language, 'public')}</span>}{project.priority && <span className={`privacy-badge priority-badge priority-${project.priority}`}>{t(language, project.priority === 'high' ? 'priorityHigh' : project.priority === 'medium' ? 'priorityMedium' : 'priorityLow')}</span>}</span>}
            </span>
            <span className="team-project-description">{project.description || t(language, 'noProjectDescription')}</span>
          </Link>
          <div className="team-project-row-meta"><small className="team-project-owner">{ownerLabel(project)}</small>{updated && <small className="team-project-created">{t(language, 'createdAt', { date: updated })}</small>}</div>
          <div className="team-role-actions">
            {canManage && <div className="team-row-actions">
              <FloatingMenu key={location.key + ':' + currentPage} label={t(language, 'teamMoreOptions', { name: project.name })} items={[
                ...(project.canManageMembers ? [{ label: t(language, 'memberManagement'), icon: 'members' as const, onSelect: () => navigateProject(ROUTES.projectMembers(project.id)) }] : []),
                { label: t(language, 'projectEdit'), icon: 'edit', onSelect: () => navigateProject(ROUTES.projectEdit(project.id)) },
                ...(project.canDelete === true ? [{ label: t(language, 'deleteProject'), icon: 'trash' as const, onSelect: () => setDeleteProjectId(project.id) }] : []),
              ]} />
            </div>}
            <TeamRoleBadge role={project.accessRole} scope="project" />
          </div>
        </li>;
      })}
    </ul> : <p className="panel team-projects-empty">{allProjects.length ? t(language, 'noProjectsMatchFilters') : t(language, 'teamHasNoProjects')}</p>}

    <footer className="team-pagination">
      <span>{visibleProjects.length ? t(language, 'projectResultsSummary', { start: (currentPage - 1) * pageSize + 1, end: Math.min(currentPage * pageSize, visibleProjects.length), count: visibleProjects.length }) : t(language, 'noProjectsMatchFilters')}</span>
      {visibleProjects.length > pageSize && <nav aria-label={t(language, 'projectPagination')} className="team-pagination-controls">
        <button type="button" className="team-secondary" disabled={currentPage === 1} onClick={() => setPage(value => Math.max(1, value - 1))}>{t(language, 'previousPage')}</button>
        {Array.from({ length: totalPages }, (_, index) => index + 1).map(pageNumber => <button type="button" key={pageNumber} className={`team-page-number${pageNumber === currentPage ? ' is-current' : ''}`} aria-current={pageNumber === currentPage ? 'page' : undefined} onClick={() => setPage(pageNumber)}>{pageNumber}</button>)}
        <button type="button" className="team-secondary" disabled={currentPage === totalPages} onClick={() => setPage(value => Math.min(totalPages, value + 1))}>{t(language, 'nextPage')}</button>
      </nav>}
    </footer>

    {deleteProject && <TeamDialog title={t(language, 'deleteProject')} action={t(language, 'confirmDelete')} danger onClose={() => setDeleteProjectId(null)} onSubmit={removeProject}>
      <p>{t(language, 'deleteNamedProjectPrompt', { name: deleteProject.name })}</p>
    </TeamDialog>}
  </div>;
}
