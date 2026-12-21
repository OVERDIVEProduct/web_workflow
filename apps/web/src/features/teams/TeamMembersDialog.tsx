import { useEffect, useState } from 'react';
import TeamDialog from './TeamDialog';
import { getTeamInvitations, mutateTeam, type Team, type TeamInvitation, type ProjectMemberRole } from './teamStore';
import { getRegisteredAccountId } from '../profile/api/registrationApi';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
export default function TeamMembersDialog({team,onClose}:{team:Team;onClose:()=>void}) {
  const { language } = usePreferences();
  const [invitations,setInvitations]=useState<TeamInvitation[]>([]);
  const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const [email,setEmail]=useState('');const [role,setRole]=useState<ProjectMemberRole>('檢視者');
  const [duration,setDuration]=useState('7d');
  const path=`/api/teams/${encodeURIComponent(team.id)}`;
  useEffect(()=>{let active=true;void getTeamInvitations(team.id).then(x=>{if(active)setInvitations(x);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[team.id]);
  async function change(url:string,method:string,body:Record<string,unknown>={}){
    if(busy)return;setBusy(true);setError('');try{await mutateTeam(url,method,body);setInvitations(await getTeamInvitations(team.id));}catch(e){setError(e instanceof Error?e.message:t(language, 'operationFailed'));}finally{setBusy(false);}
  }
  const locked=(m:Team['members'][number])=>!m.userId||m.userId===team.ownerUserId||m.userId===getRegisteredAccountId()||m.role==='擁有者'||['擁有者','管理員','owner','admin'].includes(m.rawRole??'');
  return <TeamDialog title={`${team.name} · ${t(language, 'memberManagement')}`} action={t(language, 'sendInvitation')} onClose={onClose} disabled={busy||!email.trim()} onSubmit={async()=>{await mutateTeam(`${path}/invitations`,'POST',{email,role,duration});}}>
    <h3>{t(language, 'currentTeamMembers')}</h3><ul className="project-member-list">{team.members.map(m=><li key={m.userId??m.email}>
      <span className="project-member-identity"><strong>{m.name??m.email}</strong><small>{m.email}</small></span>
      {locked(m)?<span>{m.rawRole === 'owner' || m.rawRole === '擁有者' || m.role === '擁有者' ? t(language, 'roleOwner') : m.rawRole === 'admin' || m.rawRole === '管理員' ? t(language, 'roleAdmin') : t(language, m.role === '編輯者' ? 'roleEditor' : 'roleViewer')}</span>:<><select className="field-control" aria-label={t(language, 'teamRoleForEmail', { email: m.email })} disabled={busy} value={m.role} onChange={e=>void change(`${path}/members/${encodeURIComponent(m.userId!)}`,'PATCH',{role:e.target.value})}><option value="編輯者">{t(language, 'roleEditor')}</option><option value="檢視者">{t(language, 'roleViewer')}</option></select><button type="button" className="team-secondary" disabled={busy} onClick={()=>{if(window.confirm(t(language, 'confirmRemoveEmail', { email: m.email })))void change(`${path}/members/${encodeURIComponent(m.userId!)}`,'DELETE');}}>{t(language, 'remove')}</button></>}
    </li>)}</ul>
    <h3>{t(language, 'pendingInvitations')}</h3><ul>{invitations.filter(i=>i.status==='pending').map(i=><li key={i.id}>{i.email} · {i.role} · {i.expiresAt ? new Date(i.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW') : t(language, 'neverExpires')} <button type="button" className="team-secondary" disabled={busy} onClick={()=>void change(`${path}/invitations/${encodeURIComponent(i.id)}`,'DELETE')}>{t(language, 'revoke')}</button></li>)}</ul>
    <label>{t(language, 'inviteMemberEmail')}<input className="field-control" type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label>{t(language, 'teamRole')}<select className="field-control" value={role} onChange={e=>setRole(e.target.value as ProjectMemberRole)}><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select></label>
    <label>{t(language, 'invitationDuration')}<select className="field-control" value={duration} onChange={e=>setDuration(e.target.value)}>{[['24h','duration24h'],['3d','duration3d'],['7d','duration7d'],['30d','duration30d'],['forever','neverExpires']].map(([value,key])=><option key={value} value={value}>{t(language, key as 'duration24h'|'duration3d'|'duration7d'|'duration30d'|'neverExpires')}</option>)}</select></label>
    {error&&<p role="alert">{error}</p>}
  </TeamDialog>;
}
