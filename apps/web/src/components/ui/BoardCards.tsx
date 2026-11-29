import { Link } from 'react-router';
import { useState } from 'react';
import { ROUTES } from '../../app/routes';
import type { Board } from '../../features/workflow/boards';

function BoardCard({ board, list }: { board: Board; list: boolean }) {
  const favoriteKey = `overdrive:favorite:${board.id}`;
  const [favorite, setFavorite] = useState(() => localStorage.getItem(favoriteKey) === '1');
  const path = ROUTES.workflow(board.id);
  const saved = Number(localStorage.getItem(`overdrive:board-updated:${board.id}`)) || board.createdAt;
  const date = saved ? new Date(saved).toLocaleDateString('zh-TW') : board.owner === 'demo' ? '2026/11/26' : '—';
  return <article className="board-card">
    <div className="board-preview" aria-hidden="true">
      <img src="/images/navigation/board-preview.svg" width={list ? 60 : 112} height={list ? 39 : 72} alt="" />
    </div>
    <div className="board-card-text">
      <h3><Link to={path}>{board.name}</Link></h3>
      <small>開房者：{board.ownerName || '我'}</small><small>n8n</small>
    </div>
    <div className="board-details">
      <span>{list && <small>最近更新</small>}{date}</span>
      <span className="board-visibility">{board.owner === 'demo' ? '公開' : '未設定'}</span>
    </div>
    <div className="board-actions">
      <button type="button" aria-label={`收藏「${board.name}」`} aria-pressed={favorite} onClick={() => {
        localStorage.setItem(favoriteKey, favorite ? '0' : '1');
        setFavorite(!favorite);
      }}><img width={34} height={34} src="/images/navigation/board-favorite.svg" alt="" /></button>
      <details><summary aria-label={`「${board.name}」的更多選項`}><img width={24} height={24} src="/images/navigation/board-more.svg" alt="" /></summary>
        <Link to={path}>開啟白板</Link>
      </details>
    </div>
  </article>;
}

export default function BoardCards({ boards, list = false }: { boards: Board[]; list?: boolean }) {
  if (!boards.length) return <p className="panel">沒有符合條件的白板。</p>;

  return <ul className={`board-grid${list ? ' board-grid-list' : ''}`}>
    {boards.map(board => <li key={board.id}>
      <BoardCard board={board} list={list} />
    </li>)}
  </ul>;
}
