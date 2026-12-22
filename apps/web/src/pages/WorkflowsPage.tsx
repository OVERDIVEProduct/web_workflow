import { metadataChanged } from '../features/workflow/api/metadataEvents';
import { useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import { filterBoardList, type BoardScope } from '../features/workflow/boardState';
import BoardCards from '../components/ui/BoardCards';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import type { WorkspaceContext } from '../components/layout/AppLayout';
import { fetchBoardGuestInvitations, respondBoardGuestInvitation, type BoardGuestInvitation } from '../features/workflow/api/boardSharing';

import { getRegisteredAccountId, accountChanged } from '../features/profile/api/registrationApi';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

export default function WorkflowsPage() {
  const { language } = usePreferences();
  const { boards, boardListError, boardListLoading, openCreate } = useOutletContext<WorkspaceContext>();
  const [params] = useSearchParams();
  const [scope,setScope]=useState<'all'|BoardScope>('all');
  const [teamId,setTeamId]=useState(''); const [projectId,setProjectId]=useState('');
  const [owner, setOwner] = useState('all');
  const [sort, setSort] = useState('newest');
  const [list, setList] = useState(false);
  const [page, setPage] = useState(1);
  const [invitations, setInvitations] = useState<BoardGuestInvitation[]>([]);
  const [invitationError, setInvitationError] = useState('');
  const [invitationBusy, setInvitationBusy] = useState(false);
  const [principal,setPrincipal]=useState(getRegisteredAccountId);
  useEffect(()=>{const changed=()=>{setPrincipal(getRegisteredAccountId());};window.addEventListener(accountChanged,changed);window.addEventListener('storage',changed);return()=>{window.removeEventListener(accountChanged,changed);window.removeEventListener('storage',changed);};},[]);
  useEffect(()=>{let live=true,epoch=0;setInvitations([]);const refresh=()=>{const number=++epoch;if(principal)void fetchBoardGuestInvitations(principal).then(v=>{if(live&&number===epoch&&getRegisteredAccountId()===principal)setInvitations(v);}).catch(()=>{if(live&&number===epoch)setInvitations([]);});};refresh();window.addEventListener('focus',refresh);window.addEventListener(metadataChanged,refresh);return()=>{live=false;window.removeEventListener('focus',refresh);window.removeEventListener(metadataChanged,refresh);};},[principal]);
  async function respond(id: string, action: 'accept' | 'reject') {
    setInvitationBusy(true); setInvitationError('');
    try { await respondBoardGuestInvitation(id, action,principal??''); if (action === 'accept') { window.location.reload(); return; } setInvitations(await fetchBoardGuestInvitations(principal??undefined)); }
    catch (issue) { setInvitationError(issue instanceof Error ? issue.message : t(language, 'invitationProcessFailed')); }
    finally { setInvitationBusy(false); }
  }
  const query = params.get('q')?.trim().toLocaleLowerCase() ?? '';
  const teams=[...new Map(boards.filter(b=>b.teamId).map(b=>[b.teamId!,b.teamName??b.teamId!])).entries()];
  const projects=[...new Map(boards.filter(b=>b.projectId&&(!teamId||b.teamId===teamId)).map(b=>[b.projectId!,b.projectName??b.projectId!])).entries()];
  const sortedBoards = filterBoardList(boards,scope,owner === 'favorites' ? 'all' : owner,query,teamId,projectId)
    .filter(board => owner !== 'favorites' || board.isFavorite === true)
    .map((board, index) => ({ board, index }))
    .sort((a, b) => Number(b.board.isFavorite === true) - Number(a.board.isFavorite === true) || (sort === 'name' ? a.board.name.localeCompare(b.board.name, 'zh-Hant') : sort === 'oldest' ? a.board.createdAt - b.board.createdAt : (b.board.updatedAt || b.board.createdAt) - (a.board.updatedAt || a.board.createdAt)) || a.index - b.index)
    .map(({ board }) => board);
  const pageCount = Math.max(1, Math.ceil(sortedBoards.length / 15));
  const visibleBoards = sortedBoards.slice((page - 1) * 15, page * 15);

  return <div className="page-container">
    <PageTitle title={t(language, 'navBoards')} actions={<button type="button" className="primary-button" onClick={openCreate}>{t(language, 'createNewBoard')}</button>} />
    {boardListLoading && <p className="notice" role="status">{t(language, 'loadingBoardList')}</p>}
    {boardListError && <p className="notice" role="status">{boardListError}{t(language, 'boardListUnconfirmedDetailed')}</p>}
    {principal===getRegisteredAccountId() && invitations.length > 0 && <section className="board-guest-invitations" aria-labelledby="board-guest-invitations-title"><h2 id="board-guest-invitations-title">{t(language, 'boardInvitations')}</h2>{invitations.map(invite => <article key={invite.id}><div><strong>{invite.boardName}</strong><p>{invite.email} · {invite.permission} · {invite.expiresAt?`${t(language, 'expiresAt')} ${new Date(invite.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW')}`:t(language, 'neverExpires')}</p></div><div><button type="button" className="primary-button" disabled={invitationBusy} onClick={() => void respond(invite.id, 'accept')}>{t(language, 'accept')}</button><button type="button" className="team-secondary" disabled={invitationBusy} onClick={() => void respond(invite.id, 'reject')}>{t(language, 'reject')}</button></div></article>)}{invitationError && <p className="notice" role="alert">{invitationError}</p>}</section>}
    <section aria-labelledby="boards-heading">
      <div className="section-heading">
        <h2 id="boards-heading">{query ? t(language, 'searchResults') : t(language, 'recentBoards')}</h2>
        <div className="board-section-tools">
          <nav aria-label={t(language, 'boardCategories')} className="board-filters board-scope-filters">
            {([['all','allBoards'],['personal','uncategorizedBoards'],['project','projectBoards']] as const).map(([key,labelKey]) => (
              <button
                key={key}
                type="button"
                className={`board-scope-button ${scope===key?'is-active':''}`}
                aria-pressed={scope===key}
                onClick={() => {
                  setScope(key);
                  setTeamId('');
                  setProjectId('');
                  setPage(1);
                }}
              >
                {t(language, labelKey)}
              </button>
            ))}
          </nav>

          <div className="board-filters board-filter-row">
            <select
              className="field-control"
              aria-label={t(language, 'boardAccessSource')}
              value={owner}
              onChange={event => {
                setOwner(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">{t(language, 'allBoards')}</option>
              <option value="mine">{t(language, 'myBoards')}</option>
              <option value="shared">{t(language, 'sharedWithMe')}</option>
              <option value="favorites">{t(language, 'favorites')}</option>
              <option value="favorites">{t(language, 'favorites')}</option>
            </select>

          {scope==='project'&&<select className="field-control" aria-label={t(language, 'filterTeam')} value={teamId} onChange={e=>{setTeamId(e.target.value);setProjectId('');setPage(1);}}><option value="">{t(language, 'allTeams')}</option>{teams.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>}
          {scope==='project'&&<select className="field-control" aria-label={t(language, 'filterProject')} value={projectId} onChange={e=>{setProjectId(e.target.value);setPage(1);}}><option value="">{t(language, 'allProjects')}</option>{projects.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>}
          <select className="field-control" aria-label={t(language, 'sort')} value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
            <option value="newest">{t(language, 'sortNewest')}</option><option value="oldest">{t(language, 'sortOldest')}</option><option value="name">{t(language, 'sortName')}</option>
          </select>
          <BoardViewToggle list={list} onChange={setList} />
          </div>
        </div>
      </div>
      <BoardCards boards={visibleBoards} list={list} allowOwnership />
      {sortedBoards.length > 15 && <nav className="board-pagination" aria-label={t(language, 'boardPagination')}><button type="button" className="team-secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>{t(language, 'previousPage')}</button><span>{t(language, 'pageOf', { page, pageCount })}</span><button type="button" className="team-secondary" disabled={page===pageCount} onClick={()=>setPage(p=>p+1)}>{t(language, 'nextPage')}</button></nav>}
    </section>
  </div>;
}
