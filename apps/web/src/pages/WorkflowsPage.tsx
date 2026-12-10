import { useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import BoardCards from '../components/ui/BoardCards';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import type { WorkspaceContext } from '../components/layout/AppLayout';

export default function WorkflowsPage() {
  const { boards, boardListError, boardListLoading, openCreate } = useOutletContext<WorkspaceContext>();
  const [params] = useSearchParams();
  const [owner, setOwner] = useState('all');
  const [sort, setSort] = useState('newest');
  const [list, setList] = useState(false);
  const query = params.get('q')?.trim().toLocaleLowerCase() ?? '';
  const visibleBoards = boards
    .filter(board => (owner === 'all' || board.owner === owner) && board.name.toLocaleLowerCase().includes(query))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'oldest' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt);

  return <div className="page-container">
    <PageTitle title="白板清單" />
    {boardListLoading && <p className="notice" role="status">正在載入伺服器白板清單…</p>}
    {boardListError && <p className="notice" role="status">{boardListError}目前僅顯示本機白板；伺服器清單未確認。</p>}
    <button type="button" className="create-tile" onClick={openCreate}>
      <img src="/images/editor/add.svg" width={24} height={24} alt="" />建立新白板
    </button>
    <section aria-labelledby="boards-heading">
      <div className="section-heading">
        <h2 id="boards-heading">{query ? '搜尋結果' : '最近的白板'}</h2>
        <div className="board-filters">
          <select className="field-control" aria-label="白板擁有者" value={owner} onChange={event => setOwner(event.target.value)}>
            <option value="all">所有擁有者</option><option value="self">一般白板</option><option value="demo">示範白板</option>
          </select>
          <select className="field-control" aria-label="排序" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="newest">日期新到舊</option><option value="oldest">日期舊到新</option><option value="name">名稱排序</option>
          </select>
          <BoardViewToggle list={list} onChange={setList} />
        </div>
      </div>
      <BoardCards boards={visibleBoards} list={list} />
    </section>
  </div>;
}
