import { Link } from 'react-router';
import { useEffect, useState } from 'react';
import { ROUTES } from '../../app/routes';
import { deleteBoard, updateBoardSettings, setBoardFavorite, type Board } from '../../features/workflow/boards';
import FloatingMenu from './FloatingMenu';
import BoardOwnershipDialog from '../../features/workflow/components/BoardOwnershipDialog';
import BoardSharingDialog from '../../features/workflow/components/BoardSharingDialog';
import { boardMode, canManageBoardSharing } from '../../features/workflow/boardState';
import TeamDialog from '../../features/teams/TeamDialog';
import BoardCardPreview from './BoardCardPreview';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';

function BoardCard({ board, list, allowOwnership }: { board: Board; list: boolean; allowOwnership:boolean }) {
  const { language } = usePreferences();
  const [deleting, setDeleting] = useState(false);
  const [moving,setMoving]=useState(false);
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const path = ROUTES.workflow(board.id);
  const canShare = board.storage === 'server' && canManageBoardSharing(board.accessRole);
  const canEditSettings = board.storage !== 'server' || canShare;
  const canDelete = boardMode(board.id, board) !== 'server' || board.canDelete === true;
  useEffect(() => {
    if (!canDelete) setDeleting(false);
  }, [canDelete]);
  const saved = board.storage === "server" ? board.updatedAt || board.createdAt : Number(localStorage.getItem(`overdrive:board-updated:${board.id}`)) || board.createdAt;
  const date = saved ? new Date(saved).toLocaleDateString(language === 'en' ? 'en-US' : 'zh-TW') : board.owner === 'demo' ? '2026/11/26' : '—';
  const teamName = board.teamName?.trim();
  const projectName = board.projectName?.trim();
  const affiliation = [teamName, projectName].filter((name): name is string => Boolean(name)).join(' / ');
  return <><article className="board-card">
    <BoardCardPreview board={board} list={list} />
    <div className="board-card-text">
      <h3><Link to={path}>{board.name}</Link></h3>
      <p className="board-card-description">{board.description?.trim() ?? ''}</p>
      <div className="board-card-meta-row">
        {affiliation && <small className="board-card-affiliation">{affiliation}</small>}
      </div>
    </div>
    <div className="board-details">
      <span>{list && <small>{t(language, 'boardRecentlyUpdated')}</small>}{date}</span>
      {board.priority && <span className={`privacy-badge priority-badge priority-${board.priority}`}>{t(language, board.priority === 'high' ? 'priorityHigh' : board.priority === 'medium' ? 'priorityMedium' : 'priorityLow')}</span>}
      {board.owner === 'demo' && <span className="board-visibility visibility-badge" data-privacy="Public">{t(language, 'boardPublic')}</span>}
    </div>
    <div className="board-actions">
      <button type="button" disabled={board.storage !== 'server'} title={board.storage !== 'server' ? t(language, 'boardFavoriteUnavailable') : undefined}
        aria-label={t(language, board.isFavorite ? 'boardUnfavorite' : 'boardFavorite', { name: board.name })} aria-pressed={board.isFavorite === true}
        onClick={() => { setError(''); void setBoardFavorite(board, !board.isFavorite).catch(issue => setError(issue instanceof Error ? issue.message : t(language, 'boardFavoriteError'))); }}>
        <img width={34} height={34} src={`/images/navigation/board-favorite${board.isFavorite ? '-active' : ''}.svg`} alt="" />
      </button>
      <FloatingMenu label={t(language, 'boardMoreOptions', { name: board.name })} items={[
        { label: t(language, 'boardSettings'), icon: 'edit', onSelect: () => setRenaming(true) },
        ...(canShare ? [{ label: t(language, 'boardShareSettings'), icon: 'share' as const, onSelect: () => setSharing(true) }] : []),
        ...(allowOwnership && board.storage==='server' && board.canMove ? [{ label: t(language, 'boardMove'), icon: 'move' as const, onSelect: () => setMoving(true) }] : []),
        ...(canDelete ? [{ label: t(language, 'boardDelete'), icon: 'trash' as const, onSelect: () => setDeleting(true) }] : []),
      ]} />
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
  </article>
  {canShare && sharing && <BoardSharingDialog boardId={board.id} boardName={board.name} onClose={() => setSharing(false)} />}
  {moving && <BoardOwnershipDialog board={board} onClose={()=>{setMoving(false); void import('../../features/workflow/boards').then(({refreshBoardsFromServer})=>refreshBoardsFromServer(true).catch(()=>{}));}}/>}
  {deleting && canDelete && <TeamDialog title={t(language, 'deleteBoardTitle')} action={t(language, 'confirmDelete')} danger
    onClose={() => setDeleting(false)} onSubmit={() => deleteBoard(board)}>
    <p>{t(language, 'deleteBoardPrompt', { name: board.name })}{board.storage === 'server' ? t(language, 'deleteSharedBoardInfo') : t(language, 'deleteLocalBoardInfo')}</p>
  </TeamDialog>}
  {renaming && <TeamDialog title={t(language, 'boardSettings')} action={t(language, 'saveBoardSettings')} disabled={!canEditSettings}
    onClose={() => setRenaming(false)} onSubmit={form => { if (canEditSettings) return updateBoardSettings(board, String(form.get('name') ?? ''), String(form.get('description') ?? ''), (String(form.get('priority') ?? '') || null) as Board['priority']); }}>
    <label htmlFor={`board-name-${board.id}`}>{t(language, 'boardName')}</label>
    <input id={`board-name-${board.id}`} name="name" className="field-control" defaultValue={board.name} readOnly={!canEditSettings} required maxLength={80} autoFocus />
    <label>{t(language, 'boardAffiliation')}</label>
    <p className="notice">{affiliation || t(language, 'boardAffiliationUnset')}</p>
    {allowOwnership && board.storage === 'server' && board.canMove && <button type="button" className="team-secondary" onClick={() => { setRenaming(false); setMoving(true); }}>{t(language, 'boardMove')}</button>}
    <label htmlFor={`board-description-${board.id}`}>{t(language, 'boardDescription')}</label>
    <textarea id={`board-description-${board.id}`} name="description" className="field-control" rows={3} maxLength={400} defaultValue={board.description ?? ''} readOnly={!canEditSettings} />
    <label htmlFor={`board-priority-${board.id}`}>{t(language, 'priority')}</label>
    <select id={`board-priority-${board.id}`} name="priority" className="field-control" disabled={!canEditSettings} defaultValue={board.priority ?? ''}>
      <option value="">{t(language, 'noLabel')}</option>
      <option value="low">{t(language, 'priorityLow')}</option><option value="medium">{t(language, 'priorityMedium')}</option><option value="high">{t(language, 'priorityHigh')}</option>
    </select>
    <label>{t(language, 'boardCollaboration')}</label>
    {canShare ? <button type="button" className="team-secondary" onClick={() => { setRenaming(false); setSharing(true); }}>{t(language, 'boardSharingPermissions')}</button> : <p className="notice">{t(language, 'boardSharingUnavailable')}</p>}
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
