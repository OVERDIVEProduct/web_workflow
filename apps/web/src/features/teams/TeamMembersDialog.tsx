import { useEffect, useState } from 'react';
import TeamDialog from './TeamDialog';
import { getTeamInvitations, mutateTeam, type Team, type TeamInvitation, type ProjectMemberRole } from './teamStore';
import { getRegisteredAccountId } from '../profile/api/registrationApi';
export default function TeamMembersDialog({team,onClose}:{team:Team;onClose:()=>void}) {
  const [invitations,setInvitations]=useState<TeamInvitation[]>([]);
  const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const [email,setEmail]=useState('');const [role,setRole]=useState<ProjectMemberRole>('檢視者');
  const [duration,setDuration]=useState('7d');
  const path=`/api/teams/${encodeURIComponent(team.id)}`;
  useEffect(()=>{let active=true;void getTeamInvitations(team.id).then(x=>{if(active)setInvitations(x);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[team.id]);
  async function change(url:string,method:string,body:Record<string,unknown>={}){
    if(busy)return;setBusy(true);setError('');try{await mutateTeam(url,method,body);setInvitations(await getTeamInvitations(team.id));}catch(e){setError(e instanceof Error?e.message:'操作失敗。');}finally{setBusy(false);}
  }
  const locked=(m:Team['members'][number])=>!m.userId||m.userId===team.ownerUserId||m.userId===getRegisteredAccountId()||m.role==='擁有者'||['擁有者','管理員','owner','admin'].includes(m.rawRole??'');
  return <TeamDialog title={`${team.name} · 成員管理`} action="送出邀請" onClose={onClose} disabled={busy||!email.trim()} onSubmit={async()=>{await mutateTeam(`${path}/invitations`,'POST',{email,role,duration});}}>
    <h3>目前團隊成員</h3><ul className="project-member-list">{team.members.map(m=><li key={m.userId??m.email}>
      <span className="project-member-identity"><strong>{m.name??m.email}</strong><small>{m.email}</small></span>
      {locked(m)?<span>{m.rawRole??m.role}</span>:<><select className="field-control" aria-label={`${m.email} 的團隊角色`} disabled={busy} value={m.role} onChange={e=>void change(`${path}/members/${encodeURIComponent(m.userId!)}`,'PATCH',{role:e.target.value})}><option value="編輯者">編輯者</option><option value="檢視者">檢視者</option></select><button type="button" className="team-secondary" disabled={busy} onClick={()=>{if(window.confirm(`確認移除 ${m.email}？`))void change(`${path}/members/${encodeURIComponent(m.userId!)}`,'DELETE');}}>移除</button></>}
    </li>)}</ul>
    <h3>待接受邀請</h3><ul>{invitations.filter(i=>i.status==='pending').map(i=><li key={i.id}>{i.email} · {i.role} · {i.expiresAt ? new Date(i.expiresAt).toLocaleString('zh-TW') : '永久有效'} <button type="button" className="team-secondary" disabled={busy} onClick={()=>void change(`${path}/invitations/${encodeURIComponent(i.id)}`,'DELETE')}>撤銷</button></li>)}</ul>
    <label>邀請會員 Email<input className="field-control" type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label>團隊角色<select className="field-control" value={role} onChange={e=>setRole(e.target.value as ProjectMemberRole)}><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select></label>
    <label>邀請有效期限<select className="field-control" value={duration} onChange={e=>setDuration(e.target.value)}>{[['24h','24 小時'],['3d','3 天'],['7d','7 天'],['30d','30 天'],['forever','永久有效']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    {error&&<p role="alert">{error}</p>}
  </TeamDialog>;
}
