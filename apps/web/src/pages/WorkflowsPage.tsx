import { useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import BoardCards from '../components/ui/BoardCards';
import type { WorkspaceContext } from '../components/layout/AppLayout';

export default function WorkflowsPage() {
  const { boards, openCreate } = useOutletContext<WorkspaceContext>();
  const [params] = useSearchParams();
  const [owner, setOwner] = useState('all');
  const [sort, setSort] = useState('newest');
  const [list, setList] = useState(false);
  const query = params.get('q')?.trim().toLocaleLowerCase() ?? '';
  const visibleBoards = boards
    .filter(board => (owner === 'all' || board.owner === owner) && board.name.toLocaleLowerCase().includes(query))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'zh-Hant') : sort === 'oldest' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt);

  return <div className="page-container">
    <PageTitle title="白板清單" subtitle="開啟或建立工作區的白板。" />
    <button type="button" className="create-tile" onClick={openCreate}>
      <img src="/images/editor/add.svg" width={24} height={24} alt="" />建立新白板
    </button>
    <section aria-labelledby="boards-heading">
      <div className="section-heading">
        <h2 id="boards-heading">{query ? '搜尋結果' : '最近的白板'}</h2>
        <div className="board-filters">
          <select className="field-control" aria-label="白板擁有者" value={owner} onChange={event => setOwner(event.target.value)}>
            <option value="all">所有擁有者</option><option value="self">我的白板</option><option value="demo">示範白板</option>
          </select>
          <select className="field-control" aria-label="排序" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="newest">日期新到舊</option><option value="oldest">日期舊到新</option><option value="name">名稱排序</option>
          </select>
          <button type="button" className="icon-control" aria-label="列表檢視" aria-pressed={list} onClick={() => setList(!list)}>☰</button>
        </div>
      </div>
      <BoardCards boards={visibleBoards} list={list} />
    </section>
  </div>;
}
