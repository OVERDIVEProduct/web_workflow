import { useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog from '../features/teams/TeamDialog';
import { readTeamData, writeTeamData } from '../features/teams/teamStore';
import { ROUTES, type TeamRouteState } from '../app/routes';

export default function ProjectEditPage() {
  const { projectId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState = location.state as TeamRouteState | null;
  const returnPath = returnState?.teamProjects
    ? { pathname: ROUTES.teamProjects(returnState.teamProjects.teamId) }
    : { pathname: ROUTES.teams, search: returnState?.teamOverview?.search ?? '' };
  const [error, setError] = useState('');
  const [privacyConfirmation, setPrivacyConfirmation] = useState<FormData | null>(null);
  const data = useMemo(readTeamData, []);
  const project = data.projects.find(item => item.id === projectId);
  const team = data.teams.find(item => item.id === project?.teamId);
  if (!project) return <div className="page-container"><p className="panel">找不到此專案。</p><Link className="team-secondary" to={ROUTES.teams}>返回團隊管理</Link></div>;
  const currentProject = project;
  function save(form: FormData) {
    const name = String(form.get('name') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    const teamId = String(form.get('teamId') ?? '');
    const ownerEmail = String(form.get('ownerEmail') ?? '') || undefined;
    if (!name) { setError('請輸入專案名稱。'); return; }
    if (ownerEmail && !data.teams.find(item => item.id === teamId)?.members.some(member => member.email === ownerEmail)) { setError('專案擁有者必須是所屬團隊成員。'); return; }
    writeTeamData({ ...data, projects: data.projects.map(item => item.id === projectId ? {
      ...item, name, description, teamId, ownerEmail,
      privacy: String(form.get('privacy')) as 'Public' | 'Private',
      priority: (String(form.get('priority') || '') || null) as 'high' | 'medium' | 'low' | null,
    } : item) });
    navigate(returnPath, { state: returnState });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (String(form.get('privacy')) !== (currentProject.privacy ?? 'Public')) {
      setPrivacyConfirmation(form);
      return;
    }
    save(form);
  }
  return <div className="page-container">
    <PageTitle title="專案編輯" subtitle={`${team?.name ?? '未歸屬團隊'} · ${project.name}`} actions={<Link className="team-secondary" to={returnPath} state={returnState}>{returnState?.teamProjects ? '返回專案列表' : '返回團隊管理'}</Link>} />
    <form className="panel project-edit-form" onSubmit={submit}>
      <label>團隊名稱<select className="field-control" name="teamId" defaultValue={data.teams.some(item => item.id === project.teamId) ? project.teamId : ''}><option value="">未歸屬團隊</option>{data.teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>專案擁有者（選填）<select className="field-control" name="ownerEmail" defaultValue={project.ownerEmail ?? ''}><option value="">尚未指派</option>{data.teams.flatMap(item => item.members.map(member => <option key={`${item.id}:${member.email}`} value={member.email}>{item.name} · {member.name || member.email}</option>))}</select></label>
      <label>專案名稱<input className="field-control" name="name" required maxLength={80} defaultValue={project.name}/></label>
      <label>專案簡述（非必填）<textarea className="field-control team-textarea" name="description" maxLength={400} defaultValue={project.description}/></label>
      <label>專案隱私設定<select className="field-control" name="privacy" defaultValue={project.privacy ?? 'Public'}><option value="Public">公開</option><option value="Private">私人</option></select></label>
      <label>優先程度<select className="field-control" name="priority" defaultValue={project.priority ?? ''}><option value="">無標籤</option><option value="high">高優先</option><option value="medium">中優先</option><option value="low">低優先</option></select></label>
      {error && <p role="alert">{error}</p>}
      <div className="team-toolbar"><button type="submit" className="primary-button">儲存</button><Link className="team-secondary" to={returnPath} state={returnState}>取消</Link></div>
    </form>
    {privacyConfirmation && <TeamDialog title="確認隱私設定變更" action="確認變更" onClose={() => setPrivacyConfirmation(null)} onSubmit={() => save(privacyConfirmation)}>
      <p>確認將專案隱私設定變更為「{privacyConfirmation.get('privacy') === 'Private' ? '私人' : '公開'}」？</p>
    </TeamDialog>}
  </div>;
}
