import { validateName, checkNameResponse } from '../resourceNames.ts';
import { metadataRequestTimeoutMs } from '../workflow/api/metadataEvents.ts';
import { csrfAwareFetch as fetch } from '../security/csrf';
import { getRegisteredAccountId } from '../profile/api/registrationApi.ts';
import { apiBaseUrl } from '../profile/api/apiBase.ts';

export type Role = '擁有者' | '編輯者' | '檢視者';
export type Member = { email: string; name?: string; role: Role; userId?: string; rawRole?: string; projectId?: string; teamNote?: string };
export type TeamPrivacy = 'Workspace' | 'Private';
export type ProjectPrivacy = 'Public' | 'Private';
export type ProjectPriority = 'high' | 'medium' | 'low' | null;
export type ProjectMemberRole = Extract<Role, '編輯者' | '檢視者'>;
export type ExternalProjectMember = { email: string; role: ProjectMemberRole };
export type Team = { id: string; name: string; owner: string; ownerEmail?: string; ownerUserId?: string; createdAt: number; members: Member[]; privacy?: TeamPrivacy; description?: string; canManage?: boolean; canDelete?: boolean; accessRole?: Role; projects?: Project[] };
export type Project = { id: string; teamId: string; name: string; description: string; createdAt: number; ownerEmail?: string; privacy?: ProjectPrivacy; priority: ProjectPriority; authorizedMemberEmails?: string[]; authorizedMemberRoles?: Record<string, ProjectMemberRole>; externalMembers?: ExternalProjectMember[]; legacyMemberAssignmentsMigrated?: boolean; teamName?: string; ownerUserId?: string | null; canManage?: boolean; canManageMembers?: boolean; canCreateBoard?: boolean; accessRole?: Role };
export type TeamInvitation = { id: string; teamId: string; teamName?: string; email: string; role?: ProjectMemberRole; createdAt: number; status: 'pending' | 'accepted' | 'rejected' | 'revoked' | 'expired'; expiresAt?: string | null };
export type TeamData = { teams: Team[]; projects: Project[]; invitations?: TeamInvitation[] };
const key = 'overdrive:team-preview';
const empty: TeamData = { teams: [], projects: [], invitations: [] };
export const teamDataChanged = 'overdrive:team-data-changed';
let accountId: string | null = null;
let teams: Team[] = [], projects: Project[] = [], invitations: TeamInvitation[] = [];
let generation = 0, identityGeneration = 0;
let pending: Promise<void> | undefined;
let pendingAccount: string | null = null;
let loading = false, ready = false, error = '';
const publish = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(teamDataChanged)); };
// S06: both team and project authority comes from authenticated server responses.
// Keep legacy storage untouched until the reviewed S10 migration.
export function readTeamData(): TeamData {
  const id=getRegisteredAccountId();
  return id && accountId===id ? {teams,projects,invitations} : empty;
}
// Legacy callers must not silently modify or import historical browser data.
export function writeTeamData(_data: TeamData): never {
  throw Error('正式團隊及專案只能透過 API 修改，未覆寫原始資料。');
}
export function hasLegacyProjectsForTeam(teamId:string):boolean {
  const id=getRegisteredAccountId();if(!id)return false;
  try {const raw=localStorage.getItem(`${key}:account:${id}`);if(!raw)return false;
    const data=JSON.parse(raw);return !Array.isArray(data?.projects)||data.projects.some((p:Project)=>p.teamId===teamId);
  }catch{return true;}
}
export function teamStatus(){return {loading,ready,error};}
export function resetTeamData(){generation++;identityGeneration++;accountId=null;teams=[];projects=[];invitations=[];pending=undefined;pendingAccount=null;loading=false;ready=false;error='';publish();}
async function request(path:string, method='GET', body:Record<string,unknown>={}) {
  const id=getRegisteredAccountId();if(!id)throw Error('請先登入。');
  const epoch=identityGeneration;
  const res=await fetch(`${apiBaseUrl}${path}`,{method,credentials:'include',cache:'no-store',...(method==='GET'?{signal:AbortSignal.timeout(metadataRequestTimeoutMs)}:{headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,expectedAccountId:id})})});
  const result=await res.json().catch(()=>null);
  if(epoch!==identityGeneration||getRegisteredAccountId()!==id)throw Error('會員已切換。');
  if(!res.ok){
    checkNameResponse(result);
    if(res.status===401&&method!=='GET')resetTeamData();
    throw Object.assign(Error(result?.error??`團隊服務錯誤（HTTP ${res.status}）`),{status:res.status});
  }
  if(method==='GET'&&result?.accountId!==id)throw Error('登入會員與伺服器不一致。');
  return result;
}
export function refreshTeamData(force=false): Promise<void> {
  const id=getRegisteredAccountId();if(!id){resetTeamData();return Promise.resolve();}
  if(pending&&pendingAccount===id&&!force)return pending;
  if(accountId!==id){teams=[];projects=[];invitations=[];accountId=id;ready=false;}
  const epoch=++generation;loading=true;error='';pendingAccount=id;publish();
  const promise=Promise.all([request('/api/teams'),request('/api/team-invitations'),request('/api/projects')]).then(([a,b,c])=>{
    if(epoch!==generation||getRegisteredAccountId()!==id)return;
    if(!Array.isArray(a.teams)||!Array.isArray(b.invitations)||!Array.isArray(c.projects))throw Error('團隊資料格式錯誤。');
    teams=a.teams;invitations=b.invitations;projects=c.projects;ready=true;
  }).catch(e=>{if(epoch===generation&&getRegisteredAccountId()===id){teams=[];projects=[];invitations=[];ready=false;error=e instanceof Error?e.message:'無法載入團隊。';}}).finally(()=>{
    if(epoch===generation){loading=false;pending=undefined;pendingAccount=null;publish();}
  });
  pending=promise;return promise;
}
export async function mutateTeam(path:string,method:string,body:Record<string,unknown>={}){
  const id=getRegisteredAccountId();if(!id||accountId!==id)throw Error('請先重新確認團隊資料。');
  if (typeof body.name === 'string' && (method === 'PATCH' || method === 'POST')) {
    const currentId = method === 'PATCH' ? decodeURIComponent(path.split('/').pop()!) : undefined;
    if (path.startsWith('/api/projects')) {
      validateName(projects.filter(p => p.teamId === body.teamId), body.name, currentId);
    } else if (path.startsWith('/api/teams')) {
      const owner = currentId ? teams.find(team => team.id === currentId)?.ownerUserId : id;
      if (owner) validateName(teams.filter(team => team.ownerUserId === owner), body.name, currentId);
    }
  }
  await request(path,method,body);
  if(id!==getRegisteredAccountId())throw Error('會員已切換。');
  // Discard any earlier read so a delayed response cannot restore old state.
  generation++;pending=undefined;pendingAccount=null;
  await refreshTeamData();
}
export async function mutateProject(path:string,method:string,body:Record<string,unknown>={}){return mutateTeam(path,method,body);}
export async function getTeamInvitations(id:string):Promise<TeamInvitation[]>{const result=await request(`/api/teams/${encodeURIComponent(id)}/invitations`);return result.invitations;}
export function makeTeamId() { return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
