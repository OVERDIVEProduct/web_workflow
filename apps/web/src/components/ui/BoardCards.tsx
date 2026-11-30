import { Link } from 'react-router';
import { ROUTES } from '../../app/routes';
import type { Board } from '../../features/workflow/boards';

export default function BoardCards({ boards, list = false }: { boards: Board[]; list?: boolean }) {
  if (!boards.length) return <p className="panel">沒有符合條件的白板。</p>;

  return <ul className={`board-grid${list ? ' board-grid-list' : ''}`}>
    {boards.map(board => <li key={board.id}>
      <Link className="board-card" to={ROUTES.workflow(board.id)}>
        <div className="board-preview" aria-hidden="true">
          <img src="/images/navigation/grid.svg" width={24} height={24} alt="" />
        </div>
        <div className="board-card-text">
          <h3>{board.name}</h3>
          <small>{board.owner === 'self' ? '我的白板' : '示範白板'} · n8n</small>
        </div>
      </Link>
    </li>)}
  </ul>;
}
