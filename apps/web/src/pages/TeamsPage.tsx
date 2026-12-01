import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import FloatingMenu from '../components/ui/FloatingMenu';
import BoardViewToggle from '../components/ui/BoardViewToggle';
import { ROUTES } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog, { MemberQueue } from '../features/teams/TeamDialog';
import { makeTeamId, readTeamData, writeTeamData, type Project, type Team } from '../features/teams/teamStore';
import { accountNameKey } from '../features/profile/api/registrationApi';

type Dialog = { kind: 'team' | 'project' } |
  { kind: 'renameTeam' | 'deleteTeam'; team: Team } |
  { kind: 'renameProject' | 'editProject' | 'deleteProject'; project: Project };
const titles = {
  team: '建立新團隊', project: '建立新專案', renameTeam: '更改團隊名稱',
  deleteTeam: '刪除團隊', renameProject: '重新命名專案', editProject: '編輯專案', deleteProject: '刪除專案',
};

export default function TeamsPage() {
  const [data, setData] = useState(readTeamData);
  const [teamId, setTeamId] = useState('');
  const [owner, setOwner] = useState('');
  const [sort, setSort] = useState('newest');
  const [params] = useSearchParams();
  const query = params.get('q')?.trim().toLowerCase() ?? '';
  const [list, setList] = useState(true);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [emails, setEmails] = useState<string[]>([]);
  const owners = [...new Set(data.teams.map(team => team.owner))];
  const rows = data.teams.flatMap<{ team: Team; project?: Project }>(team => {
    const projects = data.projects.filter(project => project.teamId === team.id);
    return projects.length ? projects.map(project => ({ team, project })) : [{ team, project: undefined }];
  }).filter(({ team, project }) =>
    (!owner || team.owner === owner) &&
    (query ? [team.name, project?.name, project?.description].some(text => text?.toLowerCase().includes(query)) :
      !teamId || team.id === teamId)
  ).sort((a, b) => {
    const first = a.project ?? a.team;
    const second = b.project ?? b.team;
    switch (sort) {
      case 'oldest': return first.createdAt - second.createdAt;
      case 'az': return first.name.localeCompare(second.name, 'zh-Hant');
      case 'za': return second.name.localeCompare(first.name, 'zh-Hant');
      default: return second.createdAt - first.createdAt;
    }
  });

  function open(next: Dialog) {
    setEmails([]);
    setDialog(next);
  }

  function update(form: FormData) {
    if (!dialog) return;
    const name = String(form.get('name') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    const projectTeamId = String(form.get('teamId') ?? '');
    let next = data;
    if (!dialog.kind.startsWith('delete') && !name) throw new Error('請輸入名稱。');
    switch (dialog.kind) {
      case 'team':
        next = { ...data, teams: [...data.teams, {
          id: makeTeamId(), name, owner: localStorage.getItem(accountNameKey)?.trim() || '訪客',
          createdAt: Date.now(), members: emails.map(email => ({ email, role: '檢視者' })),
        }] };
        break;
      case 'project':
        next = { ...data, projects: [...data.projects, { id: makeTeamId(), teamId: projectTeamId, name, description, createdAt: Date.now() }] };
        break;
      case 'renameTeam':
        next = { ...data, teams: data.teams.map(team => team.id === dialog.team.id ? { ...team, name } : team) };
        break;
      case 'deleteTeam':
        next = { teams: data.teams.filter(team => team.id !== dialog.team.id), projects: data.projects.filter(project => project.teamId !== dialog.team.id) };
        break;
      case 'editProject':
      case 'renameProject':
        next = { ...data, projects: data.projects.map(project => project.id !== dialog.project.id ? project :
          dialog.kind === 'editProject' ? { ...project, name, description, teamId: projectTeamId } : { ...project, name }) };
        if (dialog.kind === 'editProject' && dialog.project.teamId !== projectTeamId) {
          const { id, teamId: oldTeamId } = dialog.project;
          const moving = data.teams.find(team => team.id === oldTeamId)?.members.filter(member => member.projectId === id) ?? [];
          next.teams = data.teams.map(team => {
            if (team.id === oldTeamId) return { ...team, members: team.members.filter(member => member.projectId !== id) };
            if (team.id === projectTeamId) return { ...team, members: [...team.members, ...moving] };
            return team;
          });
        }
        break;
      case 'deleteProject':
        next = { ...data, projects: data.projects.filter(project => project.id !== dialog.project.id),
          teams: data.teams.map(team => ({ ...team, members: team.members.filter(member => member.projectId !== dialog.project.id) })) };
        break;
    }
    writeTeamData(next);
    setData(next);
    if (!next.teams.some(team => team.id === teamId)) setTeamId('');
    if (!next.teams.some(team => team.owner === owner)) setOwner('');
  }

  const editingProject = dialog && 'project' in dialog ? dialog.project : undefined;
  const deleting = dialog?.kind === 'deleteTeam' || dialog?.kind === 'deleteProject';

  return <div className="page-container">
    <PageTitle title="團隊管理" subtitle="管理團隊、專案與成員。" actions={<div className="team-toolbar">
      <Link className="team-secondary" to={ROUTES.teamMembers}>成員管理</Link>
      <button className="team-secondary" onClick={() => open({ kind: 'project' })}>新增專案</button>
      <button className="primary-button" onClick={() => open({ kind: 'team' })}>新增團隊</button>
    </div>} />
    <p className="notice team-preview-note">目前為本機預覽，變更僅保存在此瀏覽器。</p>
    <section aria-label="團隊與專案">
      <div className="team-toolbar team-filters">
        <select className="field-control" aria-label="選擇團隊" value={teamId} onChange={event => setTeamId(event.target.value)}>
          <option value="">預設總覽</option>{data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
        {teamId && data.teams.filter(team => team.id === teamId).map(team => <FloatingMenu key={team.id} label="目前團隊更多選項" items={[
          { label: '編輯名稱', icon: 'edit', onSelect: () => open({ kind: 'renameTeam', team }) },
          { label: '刪除團隊', icon: 'trash', onSelect: () => open({ kind: 'deleteTeam', team }) },
        ]} />)}
        <select className="field-control" aria-label="擁有者" value={owner} onChange={event => setOwner(event.target.value)}>
          <option value="">所有擁有者</option>{owners.map(name => <option key={name}>{name}</option>)}
        </select>
        <select className="field-control" aria-label="排序" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="newest">日期新到舊</option><option value="oldest">日期舊到新</option>
          <option value="az">名稱 A–Z</option><option value="za">名稱 Z–A</option>
        </select>
        <BoardViewToggle list={list} onChange={setList} label="團隊檢視方式" />
      </div>
      {rows.length ? <ul className={list ? 'team-results team-results-list' : 'team-results'}>
        {rows.map(({ team, project }) => {
          const id = project ? `project-${project.id}` : `team-${team.id}`;
          return <li className="panel team-result" key={id}>
            <div><small>{team.name}</small><h3>{project?.name ?? '尚無專案'}</h3>
              {project?.description && <p>{project.description}</p>}</div>
            <small className="team-owner">{team.owner}</small>
            <div className="team-row-actions">
              <FloatingMenu label={`${project?.name ?? team.name}更多選項`} items={project ? [
                { label: '編輯專案', icon: 'edit', onSelect: () => open({ kind: 'editProject', project }) },
                { label: '重新命名', icon: 'rename', onSelect: () => open({ kind: 'renameProject', project }) },
                { label: '刪除專案', icon: 'trash', onSelect: () => open({ kind: 'deleteProject', project }) },
              ] : [
                { label: '編輯名稱', icon: 'edit', onSelect: () => open({ kind: 'renameTeam', team }) },
                { label: '刪除團隊', icon: 'trash', onSelect: () => open({ kind: 'deleteTeam', team }) },
              ]} />
            </div>
          </li>;
        })}
      </ul> : <p className="panel">沒有符合條件的團隊或專案。</p>}
    </section>
    {dialog && <TeamDialog title={titles[dialog.kind]} action={deleting ? '確認刪除' : dialog.kind === 'team' || dialog.kind === 'project' ? '建立' : '儲存'}
      onClose={() => setDialog(null)} onSubmit={update} disabled={dialog.kind === 'project' && !data.teams.length} danger={deleting}>
      {deleting ? <p>{dialog.kind === 'deleteTeam' ? `刪除「${dialog.team.name}」會一併刪除所屬專案。` :
        `確定要刪除「${editingProject?.name}」？`}</p> : <>
        {(dialog.kind === 'project' || dialog.kind === 'editProject') && <label>團隊名稱
          <select name="teamId" className="field-control" required defaultValue={editingProject?.teamId || teamId}>
            <option value="" disabled>選擇團隊</option>
            {data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>}
        {dialog.kind === 'project' && !data.teams.length && <p>請先建立團隊。</p>}
        <label>{dialog.kind === 'team' || dialog.kind === 'renameTeam' ? '團隊名稱' : '專案名稱'}
          <input className="field-control" name="name" required maxLength={80} defaultValue={editingProject?.name ?? ('team' in dialog ? dialog.team.name : '')} />
        </label>
        {dialog.kind === 'team' && <MemberQueue emails={emails} setEmails={setEmails} />}
        {(dialog.kind === 'project' || dialog.kind === 'editProject') && <label>專案簡述（非必填）
          <textarea className="field-control team-textarea" name="description" maxLength={400} defaultValue={editingProject?.description} />
        </label>}
      </>}
    </TeamDialog>}
  </div>;
}
