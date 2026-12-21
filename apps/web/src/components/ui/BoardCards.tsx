import { Link, useNavigate } from 'react-router';
import { useState } from 'react';
import { ROUTES } from '../../app/routes';
import { deleteBoard, renameBoard, setBoardFavorite, type Board } from '../../features/workflow/boards';
import FloatingMenu from './FloatingMenu';
import BoardOwnershipDialog from '../../features/workflow/components/BoardOwnershipDialog';
import BoardSharingDialog from '../../features/workflow/components/BoardSharingDialog';
import { boardScope, canManageBoardSharing } from '../../features/workflow/boardState';
import TeamDialog from '../../features/teams/TeamDialog';
import BoardCardPreview from './BoardCardPreview';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';

function BoardCard({ board, list, allowOwnership }: { board: Board; list: boolean; allowOwnership:boolean }) {
  const { language } = usePreferences();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const [moving,setMoving]=useState(false);
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const path = ROUTES.workflow(board.id);
  const canShare = board.storage === 'server' && canManageBoardSharing(board.accessRole);
  const saved = board.storage === "server" ? board.updatedAt || board.createdAt : Number(localStorage.getItem(`overdrive:board-updated:${board.id}`)) || board.createdAt;
  const date = saved ? new Date(saved).toLocaleDateString(language === 'en' ? 'en-US' : 'zh-TW') : board.owner === 'demo' ? '2026/11/26' : '—';
  return <><article className="board-card">
    <BoardCardPreview board={board} list={list} />
    <div className="board-card-text">
      <h3><Link to={path}>{board.name}</Link></h3>
      <small>{t(language, 'boardOwner', { name: board.ownerName || t(language, 'boardOwnerMe') })}</small>
      <small>{t(language, board.storage === 'server' ? 'boardShared' : board.storage === 'local' ? 'boardLocalDraft' : 'boardDemo')}</small>
      {allowOwnership && board.storage==='server' && <small>{t(language, boardScope(board) === 'personal' ? 'boardScopePersonal' : boardScope(board) === 'team' ? 'boardScopeTeam' : 'boardScopeProject', { team: board.teamName ?? board.directTeamId ?? t(language, 'boardScopeTeamFallback'), project: board.projectName ?? board.projectId ?? '' })}</small>}
      <small>n8n</small>
    </div>
    <div className="board-details">
      <span>{list && <small>{t(language, 'boardRecentlyUpdated')}</small>}{date}</span>
      {board.owner === 'demo' && <span className="board-visibility visibility-badge" data-privacy="Public">{t(language, 'boardPublic')}</span>}
    </div>
    <div className="board-actions">
      <button type="button" disabled={board.storage !== 'server'} title={board.storage !== 'server' ? t(language, 'boardFavoriteUnavailable') : undefined}
        aria-label={t(language, board.isFavorite ? 'boardUnfavorite' : 'boardFavorite', { name: board.name })} aria-pressed={board.isFavorite === true}
        onClick={() => { setError(''); void setBoardFavorite(board, !board.isFavorite).catch(issue => setError(issue instanceof Error ? issue.message : t(language, 'boardFavoriteError'))); }}>
        <img width={34} height={34} src={`/images/navigation/board-favorite${board.isFavorite ? '-active' : ''}.svg`} alt="" />
      </button>
      <FloatingMenu label={t(language, 'boardMoreOptions', { name: board.name })} items={[
        { label: t(language, 'boardOpen'), icon: 'edit', onSelect: () => navigate(path) },
        ...(canShare ? [{ label: t(language, 'boardShareSettings'), icon: 'members' as const, onSelect: () => setSharing(true) }] : []),
        ...(allowOwnership && board.storage==='server' && board.canMove ? [{ label:t(language, 'boardMove'),icon:'edit' as const,onSelect:()=>setMoving(true)}] : []),
        ...(['guest-editor', 'guest-viewer'].includes(board.accessRole ?? '') ? [] : [{ label: t(language, 'boardRename'), icon: 'rename' as const, onSelect: () => setRenaming(true) }, { label: t(language, 'boardDelete'), icon: 'trash' as const, onSelect: () => setDeleting(true) }]),
      ]} />
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
  </article>
  {canShare && sharing && <BoardSharingDialog boardId={board.id} boardName={board.name} onClose={() => setSharing(false)} />}
  {moving && <BoardOwnershipDialog board={board} onClose={()=>setMoving(false)}/>}
  {deleting && <TeamDialog title={t(language, 'deleteBoardTitle')} action={t(language, 'confirmDelete')} danger
    onClose={() => setDeleting(false)} onSubmit={() => deleteBoard(board)}>
    <p>{t(language, 'deleteBoardPrompt', { name: board.name })}{board.storage === 'server' ? t(language, 'deleteSharedBoardInfo') : t(language, 'deleteLocalBoardInfo')}</p>
  </TeamDialog>}
  {renaming && <TeamDialog title={t(language, 'renameBoardTitle')} action={t(language, 'saveName')}
    onClose={() => setRenaming(false)} onSubmit={form => renameBoard(board, String(form.get('name') ?? ''))}>
    <label htmlFor={`board-name-${board.id}`}>{t(language, 'boardName')}</label>
    <input id={`board-name-${board.id}`} name="name" className="field-control" defaultValue={board.name} required maxLength={80} autoFocus />
  </TeamDialog>}
  </>;
}

export default function BoardCards({ boards, list = false, allowOwnership=false, showMore=false }: { boards: Board[]; list?: boolean; allowOwnership?:boolean; showMore?: boolean }) {
  const { language } = usePreferences();
  if (!boards.length) return <p className="panel">{t(language, 'noMatchingBoards')}</p>;

  return <ul className={`board-grid${list ? ' board-grid-list' : ''}`}>
    {boards.map(board => <li key={board.id}>
      <BoardCard board={board} list={list} allowOwnership={allowOwnership}/>
    </li>)}
    {showMore && <li><Link className="board-more-card" to={ROUTES.workflows}>
      <svg className="board-more-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h11M4 12h11M4 18h11M18 9l3 3-3 3" /></svg>
      <strong>{t(language, 'showMoreBoards')}</strong>
      <small>{t(language, 'viewAllBoardsAndFavorites')}</small>
    </Link></li>}
  </ul>;
}
