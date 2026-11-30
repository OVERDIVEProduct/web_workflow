import { useState } from 'react';
import { Link } from 'react-router';
import { MoreHorizontal, Settings } from 'lucide-react';
import { ROUTES } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import TeamDialog, { MemberQueue } from '../features/teams/TeamDialog';
import { readTeamData, writeTeamData, type Role } from '../features/teams/teamStore';

export default function TeamMembersPage() {
  const [data, setData] = useState(readTeamData);
  const [teamId, setTeamId] = useState(data.teams[0]?.id ?? '');
  const [projectId, setProjectId] = useState('');
  const [editing, setEditing] = useState(false);
  const [emails, setEmails] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const team = data.teams.find(item => item.id === teamId);
  const projects = data.projects.filter(project => project.teamId === teamId);
  const members = team?.members.filter(member => !member.projectId || member.projectId === projectId) ?? [];

  function saveMembers() {
    if (!team || !emails.length) return;
    const existing = new Set(members.map(member => member.email.toLowerCase()));
    if (emails.some(email => existing.has(email))) throw new Error('部分 Email 已在此名單中。');
    const next = { ...data, teams: data.teams.map(item => item.id !== teamId ? item : {
      ...item,
      members: [...item.members, ...emails.map(email => ({ email, role: '檢視者' as const, projectId: projectId || undefined }))],
    }) };
    writeTeamData(next);
    setData(next);
    setStatus('已儲存到此瀏覽器的預覽名單。');
  }

  function changeRole(email: string, scope: string | undefined, role: Role) {
    const next = { ...data, teams: data.teams.map(item => item.id !== teamId ? item : {
      ...item,
      members: item.members.map(member => member.email === email && member.projectId === scope ? { ...member, role } : member),
    }) };
    try {
      writeTeamData(next);
      setData(next);
      setStatus('已更新預覽權限。');
    } catch {
      setStatus('無法儲存權限變更。');
    }
  }

  return <div className="page-container">
    <PageTitle title="團隊成員管理" subtitle="查看成員與專案存取權限。"
      actions={<Link className="team-secondary" to={ROUTES.teams}>返回團隊管理</Link>} />
    <p className="notice team-preview-note">目前為本機預覽。新增成員不會寄信，權限變更只會記錄在此瀏覽器。</p>
    <div className="team-toolbar team-filters">
      <select className="field-control" aria-label="團隊" value={teamId} onChange={event => {
        setTeamId(event.target.value); setProjectId(''); setStatus('');
      }}>
        {!data.teams.length && <option value="">沒有可選團隊</option>}
        {data.teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select className="field-control" aria-label="專案" value={projectId} onChange={event => { setProjectId(event.target.value); setStatus(''); }}>
        <option value="">團隊成員</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      <button className="primary-button" disabled={!team} onClick={() => { setEmails([]); setEditing(true); }}>新增成員</button>
      <button className="icon-control" aria-label="成員設定（尚未開放）" title="成員設定尚未開放" disabled><Settings size={20} /></button>
    </div>
    {status && <p role="status">{status}</p>}
    <div className="panel team-table-wrap">
      <table className="team-table">
        <thead><tr><th scope="col">名稱</th><th scope="col">Email</th><th scope="col">權限</th><th scope="col">操作</th></tr></thead>
        <tbody>{members.length ? members.map(member => <tr key={`${member.email}:${member.projectId ?? ''}`}>
          <td>{member.name || '—'}</td><td>{member.email}</td>
          <td>{member.role === '擁有者' ? member.role : <select className="field-control" aria-label={`${member.email}的權限`}
            value={member.role} onChange={event => changeRole(member.email, member.projectId, event.target.value as Role)}>
            <option>編輯者</option><option>檢視者</option>
          </select>}</td>
          <td><button className="icon-control" aria-label="成員更多選項（尚未開放）" disabled><MoreHorizontal size={20} /></button></td>
        </tr>) : <tr><td colSpan={4}>目前沒有成員。</td></tr>}</tbody>
      </table>
    </div>
    {editing && <TeamDialog title="新增成員" action="儲存" onClose={() => setEditing(false)} onSubmit={saveMembers} disabled={!emails.length}>
      <MemberQueue emails={emails} setEmails={setEmails} />
    </TeamDialog>}
  </div>;
}
