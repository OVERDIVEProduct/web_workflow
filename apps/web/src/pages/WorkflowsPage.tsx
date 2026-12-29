import { useConfirmAction } from '../components/ui/ConfirmAction';
import { useUnexpiredInvitations } from '../features/teams/useTeamData';
import { metadataChanged } from '../features/workflow/api/metadataEvents';
import { sharingFailure, sharingSuccess } from '../features/workflow/sharingFeedback';
import { useEffect, useState } from 'react';
import { ROUTES } from '../app/routes';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router';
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
  const {confirm,confirmation}=useConfirmAction();
  const { boards, boardListError, boardListLoading, openCreate, onInvitationAccepted } = useOutletContext<WorkspaceContext>();
  const navigate=useNavigate();
  const [message,setMessage]=useState('');
  const [params] = useSearchParams();
  const [scope,setScope]=useState<'all'|BoardScope>('all');
  const [teamId,setTeamId]=useState(''); const [projectId,setProjectId]=useState('');
  const [owner, setOwner] = useState('all');
  const [sort, setSort] = useState('newest');
  const [list, setList] = useState(false);
  const [page, setPage] = useState(1);
  const [invitations, setInvitations] = useState<BoardGuestInvitation[]>([]);
  const pending = useUnexpiredInvitations(invitations);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, retry] = useState(0);
  const [rejectingId, setRejectingId] = useState<string>();
  const date = (value: string) => new Date(value).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW');
  const [invitationError, setInvitationError] = useState('');
  const [invitationBusy, setInvitationBusy] = useState(false);
  const [principal,setPrincipal]=useState(getRegisteredAccountId);
  useEffect(()=>{const changed=()=>{setPrincipal(getRegisteredAccountId());};window.addEventListener(accountChanged,changed);window.addEventListener('storage',changed);return()=>{window.removeEventListener(accountChanged,changed);window.removeEventListener('storage',changed);};},[]);
  useEffect(() => {
    let epoch = 0;
    setInvitations([]);
    setLoadFailed(false);
    const refresh = async () => {
      if (!principal) return;
      const current = ++epoch;
      try {
        const items = await fetchBoardGuestInvitations(principal);
        if (current !== epoch || getRegisteredAccountId() !== principal) return;
        setInvitations(items);
        setLoadFailed(false);
      } catch {
        if (current !== epoch || getRegisteredAccountId() !== principal) return;
        setInvitations([]);
        setLoadFailed(true);
      }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener(metadataChanged, refresh);
    return () => {
      ++epoch;
      window.removeEventListener('focus', refresh);
      window.removeEventListener(metadataChanged, refresh);
    };
  }, [principal, reload]);
  async function respond(id: string, action: 'accept' | 'reject') {
    if(invitationBusy)return;
    setInvitationBusy(true); setInvitationError('');
    const invitation=pending.find(item=>item.id===id);
    setMessage('');
    try {
      if(!invitation||!principal||(invitation.expiresAt && Date.parse(invitation.expiresAt)<=Date.now())){
        setInvitationError(t(language, 's26NewerInvitation'));
        return;
      }
      const result=await respondBoardGuestInvitation(id,action,principal,invitation.permission);
      if(getRegisteredAccountId()!==principal)return;
      setInvitations(current=>current.filter(i=>i.id!==id));
      window.dispatchEvent(new Event(metadataChanged));
      if (action === 'accept') {
        onInvitationAccepted(result.boardId);
        navigate(ROUTES.workflow(result.boardId));
      } else setMessage(sharingSuccess('decline', language));
    } catch(issue) {
      if (getRegisteredAccountId() !== principal) return;
      setInvitationError(sharingFailure(action === 'accept' ? 'accept' : 'decline', issue, language));
      window.dispatchEvent(new Event(metadataChanged));
    }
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
    {pending.some(item => item.id === rejectingId) && confirmation}
    {loadFailed && <p role="alert">{t(language, 'boardInboxLoadFailed')}{' '}
      <button type="button" className="team-secondary" onClick={() => retry(n => n + 1)}>{t(language, 'retry')}</button>
    </p>}
    {invitationError&&<p role="alert">{invitationError}</p>}
    {message&&<p role="status">{message}</p>}
    {principal===getRegisteredAccountId() && pending.length>0&&<section className="board-guest-invitations" aria-labelledby="board-guest-invitations-title">
      <h2 id="board-guest-invitations-title">{t(language,'boardInvitations')}</h2>
      {pending.map(i=><article key={i.id}>
        {i.avatar&&<img alt="" src={i.avatar}/>}
        <div><strong>{t(language, 'boardInboxFrom', {name:i.inviterName ?? '', board:i.boardName})}</strong>
          <p>{i.projectName&&i.projectName+" · "}{t(language, i.permission==='編輯者'?'roleEditor':'roleViewer')} · {t(language,'boardInboxSent')} {date(i.createdAt)} · {i.expiresAt?t(language,'expiresAt')+' '+date(i.expiresAt):t(language,'neverExpires')}</p>
        </div>
        <div><button className="primary-button" disabled={invitationBusy} onClick={()=>void respond(i.id,'accept')}>{t(language,'boardInboxOpen')}</button>
          <button className="team-secondary" disabled={invitationBusy} onClick={()=>{
            setRejectingId(i.id);
            confirm({title:t(language,'reject')+(language==='en'?'?':'？'),detail:[i.inviterName,i.boardName,i.email].filter(Boolean).join(' · '),label:t(language,'reject'),execute:()=>void respond(i.id,'reject')});
          }}>{t(language,'reject')}</button>
        </div>
      </article>)}
    </section>}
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
