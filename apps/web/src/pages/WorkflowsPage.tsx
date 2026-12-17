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

export default function WorkflowsPage() {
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
    catch (issue) { setInvitationError(issue instanceof Error ? issue.message : '處理邀請失敗。'); }
    finally { setInvitationBusy(false); }
  }
  const query = params.get('q')?.trim().toLocaleLowerCase() ?? '';
  const teams=[...new Map(boards.filter(b=>b.teamId).map(b=>[b.teamId!,b.teamName??b.teamId!])).entries()];
  const projects=[...new Map(boards.filter(b=>b.projectId&&(!teamId||b.teamId===teamId)).map(b=>[b.projectId!,b.projectName??b.projectId!])).entries()];
  const sortedBoards = filterBoardList(boards,scope,owner,query,teamId,projectId)
    .map((board, index) => ({ board, index }))
    .sort((a, b) => Number(b.board.isFavorite === true) - Number(a.board.isFavorite === true) || (sort === 'name' ? a.board.name.localeCompare(b.board.name, 'zh-Hant') : sort === 'oldest' ? a.board.createdAt - b.board.createdAt : (b.board.updatedAt || b.board.createdAt) - (a.board.updatedAt || a.board.createdAt)) || a.index - b.index)
    .map(({ board }) => board);
  const pageCount = Math.max(1, Math.ceil(sortedBoards.length / 15));
  const visibleBoards = sortedBoards.slice((page - 1) * 15, page * 15);

  return <div className="page-container">
    <PageTitle title="白板清單" actions={<button type="button" className="primary-button" onClick={openCreate}>建立新白板</button>} />
    {boardListLoading && <p className="notice" role="status">正在載入伺服器白板清單…</p>}
    {boardListError && <p className="notice" role="status">{boardListError}伺服器清單未確認；若保留上次清單，僅供暫時顯示，實際權限以伺服器為準。</p>}
    {principal===getRegisteredAccountId() && invitations.length > 0 && <section className="board-guest-invitations" aria-labelledby="board-guest-invitations-title"><h2 id="board-guest-invitations-title">白板分享邀請</h2>{invitations.map(invite => <article key={invite.id}><div><strong>{invite.boardName}</strong><p>{invite.email} · {invite.permission} · {invite.expiresAt?'到期 '+new Date(invite.expiresAt).toLocaleString('zh-TW'):'永久有效'}</p></div><div><button type="button" className="primary-button" disabled={invitationBusy} onClick={() => void respond(invite.id, 'accept')}>接受</button><button type="button" className="team-secondary" disabled={invitationBusy} onClick={() => void respond(invite.id, 'reject')}>拒絕</button></div></article>)}{invitationError && <p className="notice" role="alert">{invitationError}</p>}</section>}
    <section aria-labelledby="boards-heading">

      <div className="section-heading">
        <h2 id="boards-heading">{query ? '搜尋結果' : '最近的白板'}</h2>
        <div className="board-section-tools">
          <nav aria-label="白板分類" className="board-filters board-scope-filters">
            {([['all','全部白板'],['personal','未分類白板'],['team','團隊白板'],['project','專案白板']] as const).map(([key,label]) => (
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
                {label}
              </button>
            ))}
          </nav>

          <div className="board-filters board-filter-row">
            <select
              className="field-control"
              aria-label="白板存取來源"
              value={owner}
              onChange={event => {
                setOwner(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">所有白板</option>
              <option value="mine">我的白板</option>
              <option value="shared">與我分享</option>
            </select>

          {(scope==='team'||scope==='project')&&<select className="field-control" aria-label="篩選團隊" value={teamId} onChange={e=>{setTeamId(e.target.value);setProjectId('');setPage(1);}}><option value="">所有團隊</option>{teams.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>}
          {scope==='project'&&<select className="field-control" aria-label="篩選專案" value={projectId} onChange={e=>{setProjectId(e.target.value);setPage(1);}}><option value="">所有專案</option>{projects.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>}
          <select className="field-control" aria-label="排序" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
            <option value="newest">日期新到舊</option><option value="oldest">日期舊到新</option><option value="name">名稱排序</option>
          </select>
          <BoardViewToggle list={list} onChange={setList} />
          </div>
        </div>
      </div>
      <BoardCards boards={visibleBoards} list={list} allowOwnership />
      {sortedBoards.length > 15 && <nav className="board-pagination" aria-label="白板分頁"><button type="button" className="team-secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>上一頁</button><span>第 {page} / {pageCount} 頁</span><button type="button" className="team-secondary" disabled={page===pageCount} onClick={()=>setPage(p=>p+1)}>下一頁</button></nav>}
    </section>
  </div>;
}
