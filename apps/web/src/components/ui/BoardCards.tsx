import { Link, useNavigate } from 'react-router';
import { useState } from 'react';
import { ROUTES } from '../../app/routes';
import { deleteBoard, renameBoard, setBoardFavorite, type Board } from '../../features/workflow/boards';
import FloatingMenu from './FloatingMenu';
import BoardOwnershipDialog from '../../features/workflow/components/BoardOwnershipDialog';
import BoardSharingDialog from '../../features/workflow/components/BoardSharingDialog';
import { boardScopeLabel, canManageBoardSharing } from '../../features/workflow/boardState';
import TeamDialog from '../../features/teams/TeamDialog';
import BoardCardPreview from './BoardCardPreview';

function BoardCard({ board, list, allowOwnership }: { board: Board; list: boolean; allowOwnership:boolean }) {
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const [moving,setMoving]=useState(false);
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const path = ROUTES.workflow(board.id);
  const canShare = board.storage === 'server' && canManageBoardSharing(board.accessRole);
  const saved = board.storage === "server" ? board.updatedAt || board.createdAt : Number(localStorage.getItem(`overdrive:board-updated:${board.id}`)) || board.createdAt;
  const date = saved ? new Date(saved).toLocaleDateString('zh-TW') : board.owner === 'demo' ? '2026/11/26' : '—';
  return <><article className="board-card">
    <BoardCardPreview board={board} list={list} />
    <div className="board-card-text">
      <h3><Link to={path}>{board.name}</Link></h3>
      <small>開房者：{board.ownerName || '我'}</small>
      <small>{board.storage === 'server' ? '共用白板' : board.storage === 'local' ? '本機草稿' : 'Demo'}</small>
      {allowOwnership && board.storage==='server' && <small>{boardScopeLabel(board)}</small>}
      <small>n8n</small>
    </div>
    <div className="board-details">
      <span>{list && <small>最近更新</small>}{date}</span>
      {board.owner === 'demo' && <span className="board-visibility visibility-badge" data-privacy="Public">公開</span>}
    </div>
    <div className="board-actions">
      <button type="button" disabled={board.storage !== 'server'} title={board.storage !== 'server' ? '此白板尚未儲存在伺服器，無法收藏' : undefined}
        aria-label={`${board.isFavorite ? '取消收藏' : '收藏'}「${board.name}」`} aria-pressed={board.isFavorite === true}
        onClick={() => { setError(''); void setBoardFavorite(board, !board.isFavorite).catch(issue => setError(issue instanceof Error ? issue.message : '無法更新收藏狀態，請再試一次。')); }}>
        <img width={34} height={34} src={`/images/navigation/board-favorite${board.isFavorite ? '-active' : ''}.svg`} alt="" />
      </button>
      <FloatingMenu label={`「${board.name}」的更多選項`} items={[
        { label: '開啟白板', icon: 'edit', onSelect: () => navigate(path) },
        ...(canShare ? [{ label: '分享設定', icon: 'members' as const, onSelect: () => setSharing(true) }] : []),
        ...(allowOwnership && board.storage==='server' && board.canMove ? [{ label:'移動白板',icon:'edit' as const,onSelect:()=>setMoving(true)}] : []),
        ...(['guest-editor', 'guest-viewer'].includes(board.accessRole ?? '') ? [] : [{ label: '重新命名', icon: 'rename' as const, onSelect: () => setRenaming(true) }, { label: '刪除白板', icon: 'trash' as const, onSelect: () => setDeleting(true) }]),
      ]} />
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
  </article>
  {canShare && sharing && <BoardSharingDialog boardId={board.id} boardName={board.name} onClose={() => setSharing(false)} />}
  {moving && <BoardOwnershipDialog board={board} onClose={()=>setMoving(false)}/>}
  {deleting && <TeamDialog title="刪除白板" action="確認刪除" danger
    onClose={() => setDeleting(false)} onSubmit={() => deleteBoard(board)}>
    <p>確定要刪除「{board.name}」？{board.storage === 'server' ? '此白板會從共用清單移除，並停止目前開啟的協作連線。' : '此白板將從目前瀏覽器的清單移除。'}</p>
  </TeamDialog>}
  {renaming && <TeamDialog title="重新命名白板" action="儲存名稱"
    onClose={() => setRenaming(false)} onSubmit={form => renameBoard(board, String(form.get('name') ?? ''))}>
    <label htmlFor={`board-name-${board.id}`}>白板名稱</label>
    <input id={`board-name-${board.id}`} name="name" className="field-control" defaultValue={board.name} required maxLength={80} autoFocus />
  </TeamDialog>}
  </>;
}

export default function BoardCards({ boards, list = false, allowOwnership=false, showMore=false }: { boards: Board[]; list?: boolean; allowOwnership?:boolean; showMore?: boolean }) {
  if (!boards.length) return <p className="panel">沒有符合條件的白板。</p>;

  return <ul className={`board-grid${list ? ' board-grid-list' : ''}`}>
    {boards.map(board => <li key={board.id}>
      <BoardCard board={board} list={list} allowOwnership={allowOwnership}/>
    </li>)}
    {showMore && <li><Link className="board-more-card" to={ROUTES.workflows}>
      <svg className="board-more-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h11M4 12h11M4 18h11M18 9l3 3-3 3" /></svg>
      <strong>顯示更多白板</strong>
      <small>查看所有白板與收藏</small>
    </Link></li>}
  </ul>;
}
