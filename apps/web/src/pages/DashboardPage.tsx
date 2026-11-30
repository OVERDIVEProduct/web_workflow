import { Link, useOutletContext } from 'react-router';
import { ROUTES } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import BoardCards from '../components/ui/BoardCards';
import { readTeamData } from '../features/teams/teamStore';
import { accountNameKey } from '../features/profile/api/registrationApi';
import type { WorkspaceContext } from '../components/layout/AppLayout';

export default function DashboardPage() {
  const { boards, openCreate } = useOutletContext<WorkspaceContext>();
  const name = localStorage.getItem(accountNameKey)?.trim();
  return <div className="page-container">
    <PageTitle title={name ? `${name}，歡迎回來！` : '歡迎回來！'} subtitle="工作區總覽"
      actions={<button type="button" className="primary-button" onClick={openCreate}>建立新白板</button>} />
    <div className="stat-grid">
      <div className="panel"><small>我的工作區</small><strong>個人工作區</strong></div>
      <div className="panel"><small>白板數量</small><strong>{boards.length}</strong></div>
      <div className="panel"><small>團隊數量</small><strong>{readTeamData().teams.length}</strong><small>本機預覽</small></div>
    </div>
    <section aria-labelledby="recent-boards">
      <div className="section-heading"><h2 id="recent-boards">最近的白板</h2><Link to={ROUTES.workflows}>查看全部</Link></div>
      <BoardCards boards={[...boards].sort((a, b) => b.createdAt - a.createdAt).slice(0, 4)} />
    </section>
  </div>;
}
