import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog from '../features/teams/TeamDialog';
import { mutateProject } from '../features/teams/teamStore';
import { useTeamData } from '../features/teams/useTeamData';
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
  const [busy,setBusy]=useState(false);
  const [selectedTeam,setSelectedTeam]=useState<string|null>(null);
  const [selectedOwner,setSelectedOwner]=useState<string|null>(null);
  const [privacyConfirmation, setPrivacyConfirmation] = useState<FormData | null>(null);
  const {data,loading,ready,error:teamError}=useTeamData();
  const project = data.projects.find(item => item.id === projectId);
  const team = data.teams.find(item => item.id === project?.teamId);
  if (loading && !ready) return <div className="page-container"><p role="status">正在載入團隊…</p></div>;
  if (teamError && !ready) return <div className="page-container"><p role="alert">{teamError}</p></div>;
  if (!project) return <div className="page-container"><p className="panel">找不到此專案。</p><Link className="team-secondary" to={ROUTES.teams}>返回團隊管理</Link></div>;
  if (!project.canManage) return <div className="page-container"><p role="alert">沒有專案管理權限。</p><Link to={ROUTES.teams}>返回團隊管理</Link></div>;
  const currentProject = project;
  const projectPrivacy = currentProject.privacy ?? 'Private';
  const activeTeam=selectedTeam??project.teamId;
  const activeOwner=selectedOwner??project.ownerEmail??'';
  async function save(form: FormData) {
    if(busy)return;setBusy(true);setError('');
    try {
    const name = String(form.get('name') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    const teamId = String(form.get('teamId') ?? '');
    const ownerEmail = String(form.get('ownerEmail') ?? '') || undefined;
    if (!name) throw Error('請輸入專案名稱。');
    await mutateProject(`/api/projects/${encodeURIComponent(projectId)}`,'PATCH',{
      name,description,teamId,ownerEmail,privacy:String(form.get('privacy') ?? projectPrivacy),
      priority:String(form.get('priority')||'')||null,
    });
    navigate(returnPath, { state: returnState });
    } catch(e){setError(e instanceof Error?e.message:'無法儲存。');setPrivacyConfirmation(null);}finally{setBusy(false);}
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (String(form.get('privacy') ?? projectPrivacy) !== projectPrivacy) {
      setPrivacyConfirmation(form);
      return;
    }
    save(form);
  }
  return <div className="page-container">
    <PageTitle title="專案編輯" subtitle={`${team?.name ?? '未歸屬團隊'} · ${project.name}`} back={<Link to={returnPath} state={returnState}>{returnState?.teamProjects ? '返回專案列表' : '返回團隊管理'}</Link>} />
    <form className="panel project-edit-form" onSubmit={submit}>
      <label>團隊名稱<select className="field-control" name="teamId" required value={activeTeam} onChange={e=>{setSelectedTeam(e.target.value);setSelectedOwner('');}}>{!data.teams.some(item=>item.id===project.teamId)&&<option value={project.teamId}>{project.teamName??'所屬團隊'}</option>}{data.teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>專案擁有者（選填）<select className="field-control" name="ownerEmail" value={activeOwner} onChange={e=>setSelectedOwner(e.target.value)}><option value="">沿用團隊管理權限（預設）</option>{!data.teams.some(t=>t.id===activeTeam)&&activeOwner&&<option value={activeOwner}>{activeOwner}</option>}{(data.teams.find(item=>item.id===activeTeam)?.members??[]).map(member=><option key={member.userId??member.email} value={member.email}>{member.name||member.email}</option>)}</select></label>
      <label>專案名稱<input className="field-control" name="name" required maxLength={80} defaultValue={project.name}/></label>
      <label>專案簡述（非必填）<textarea className="field-control team-textarea" name="description" maxLength={400} defaultValue={project.description}/></label>
      <label>專案隱私設定<select className="field-control" name="privacy" defaultValue={projectPrivacy} disabled={!project.canManageMembers}><option value="Public">公開（團隊成員可存取）</option><option value="Private">私人（僅限授權成員）</option></select></label>
      <label>優先程度<select className="field-control" name="priority" defaultValue={project.priority ?? ''}><option value="">無標籤</option><option value="high">高優先</option><option value="medium">中優先</option><option value="low">低優先</option></select></label>
      {error && <p role="alert">{error}</p>}
      <div className="team-toolbar"><button type="submit" disabled={busy} className="primary-button">{busy?'儲存中…':'儲存'}</button><Link className="team-secondary" to={returnPath} state={returnState}>取消</Link></div>
    </form>
    {privacyConfirmation && <TeamDialog title="確認隱私設定變更" action="確認變更" onClose={() => setPrivacyConfirmation(null)} onSubmit={() => save(privacyConfirmation)}>
      <p>確認將專案隱私設定變更為「{privacyConfirmation.get('privacy') === 'Private' ? '私人' : '公開'}」？</p>
    </TeamDialog>}
  </div>;
}
