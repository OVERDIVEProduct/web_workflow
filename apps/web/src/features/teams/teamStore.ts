import { validateName, checkNameResponse } from '../resourceNames.ts';
import { metadataRequestTimeoutMs } from '../workflow/api/metadataEvents.ts';
import { csrfAwareFetch as fetch } from '../security/csrf.ts';
import { getRegisteredAccountId } from '../profile/api/registrationApi.ts';
import { apiBaseUrl } from '../profile/api/apiBase.ts';
import { getPreferences } from '../preferences/preferences.ts';
import { t } from '../preferences/translations.ts';
import { requestFailureKey, retryAt } from '../errors/requestFailure.ts';

export type Role = '擁有者' | '編輯者' | '檢視者';
export type Member = { email: string; name?: string; role: Role; userId?: string; membershipVersion?: number; rawRole?: string; projectId?: string; teamNote?: string };
export type TeamPrivacy = 'Workspace' | 'Private';
export type ProjectPrivacy = 'Public' | 'Private';
export type ProjectPriority = 'high' | 'medium' | 'low' | null;
export type ProjectMemberRole = Extract<Role, '編輯者' | '檢視者'>;
export type ExternalProjectMember = { email: string; role: ProjectMemberRole };
export type ProjectGrant = Omit<ExternalProjectMember, 'role'> & { name?: string; role: ProjectMemberRole | 'blocked'; userId: string; source: 'team' | 'external'; membershipVersion: number | null };
export type Team = { id: string; name: string; owner: string; ownerEmail?: string; ownerUserId?: string; createdAt: number; members: Member[]; privacy?: TeamPrivacy; description?: string; canManage?: boolean; canDelete?: boolean; accessRole?: Role; projects?: Project[] };
export type Project = { id: string; teamId: string; name: string; description: string; createdAt: number; ownerEmail?: string; privacy?: ProjectPrivacy; priority: ProjectPriority; memberGrants?: ProjectGrant[]; authorizedMemberEmails?: string[]; authorizedMemberRoles?: Record<string, ProjectMemberRole>; externalMembers?: ExternalProjectMember[]; legacyMemberAssignmentsMigrated?: boolean; teamName?: string; ownerUserId?: string | null; canManage?: boolean; canManageMembers?: boolean; canCreateBoard?: boolean; canDelete?: boolean; accessRole?: Role };
export type TeamInvitation = { id: string; teamId: string; teamName?: string; email: string; role?: ProjectMemberRole; createdAt: number; status: 'pending' | 'accepted' | 'rejected' | 'revoked' | 'expired'; expiresAt?: string | null; joinImpact?: string };
export type ProjectInvitation = { id: string; projectId: string; projectName?: string; userId?: string; email: string; role: ProjectMemberRole; createdAt: string; status: 'pending' | 'accepted' | 'rejected' | 'revoked' | 'expired'; expiresAt?: string | null; respondedAt?: string | null };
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
// Do not offer the management menu from a cached roster after an explicit denial,
// even if the next GET /teams is unavailable.
export function invalidateTeamManagement(team: Team, status: 403 | 404) {
  if (!teams.includes(team) || accountId !== getRegisteredAccountId()) return;
  teams = status === 404 ? teams.filter(item => item !== team) :
    teams.map(item => item === team ? { ...item, canManage: false, canDelete: false } : item);
  void refreshTeamData(true);
}
export function resetTeamData(reason=''){generation++;identityGeneration++;accountId=null;teams=[];projects=[];invitations=[];pending=undefined;pendingAccount=null;loading=false;ready=false;error=reason;publish();}
async function request(path:string, method='GET', body:Record<string,unknown>={}, signal?: AbortSignal) {
  const id=getRegisteredAccountId();if(!id)throw Error('請先登入。');
  const epoch=identityGeneration;
  const timed = method === 'GET' || /^\/api\/teams\/[^/]+\/(members|invitations)/.test(path);
  const res=await fetch(`${apiBaseUrl}${path}`,{method,credentials:'include',cache:'no-store',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(metadataRequestTimeoutMs)]) :
      timed ? AbortSignal.timeout(metadataRequestTimeoutMs) : undefined,
    ...(method==='GET'?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,expectedAccountId:id})})}).catch(issue => {
      if (signal?.aborted) throw issue;
      throw Object.assign(Error(t(getPreferences().language, requestFailureKey(issue))), { cause: issue, name: issue instanceof Error ? issue.name : 'Error' });
    });
  const result=await res.json().catch(issue=>{if(res.ok)throw issue;return null;});
  if(epoch!==identityGeneration||getRegisteredAccountId()!==id)throw Error('會員已切換。');
  if(!res.ok){
    checkNameResponse(result);
    if(method!=='GET' && (res.status===401 || result?.code==='TEAM_SESSION_CHANGED'))resetTeamData();
    const invitation = /^\/api\/(?:team|project)-invitations\//.test(path);
    const generic = [401,403,404,410,429].includes(res.status) || res.status >= 500;
    const message = generic ? t(getPreferences().language, requestFailureKey({status:res.status}, invitation)) : result?.error ?? t(getPreferences().language, requestFailureKey({status:res.status}));
    throw Object.assign(Error(message),{status:res.status,code:result?.code,retryAt:retryAt(res.headers.get('Retry-After'))});
  }
  if(method==='GET'&&result?.accountId!==id)throw Object.assign(Error('登入會員與伺服器不一致。'),{status:401});
  return result;
}
export async function checkInvitationEmail(scope: 'teams' | 'projects', id: string, email: string, signal: AbortSignal) {
  const result = await request(`/api/${scope}/${encodeURIComponent(id)}/email-registration`, 'POST', { email }, signal);
  if (result.accountId !== getRegisteredAccountId() || typeof result.registered !== 'boolean') {
    throw new Error('Invalid invitation check response');
  }
  return result.registered;
}

export function refreshTeamData(force=false): Promise<void> {
  const id=getRegisteredAccountId();if(!id){resetTeamData();return Promise.resolve();}
  if(pending&&pendingAccount===id&&!force)return pending;
  if(accountId!==id){teams=[];projects=[];invitations=[];accountId=id;ready=false;error='';}
  const epoch=++generation;loading=true;pendingAccount=id;publish();
  // Refresh independently. A temporary failure must not hide a newer permission
  // change from another endpoint or unmount a dialog backed by a valid roster.
  let failure = '';
  async function readList<T>(path:string, field:string):Promise<T[] | undefined> {
    try {
      const result = await request(path);
      if (!Array.isArray(result[field])) throw Error('團隊資料格式錯誤。');
      return result[field];
    } catch (issue) {
      const status = (issue as {status?:number}).status;
      if (status === 401 || status === 403) throw issue;
      failure ||= issue instanceof Error ? issue.message : '無法載入團隊。';
    }
  }
  const promise=Promise.all([
    readList<Team>('/api/teams','teams'),
    readList<TeamInvitation>('/api/team-invitations','invitations'),
    readList<Project>('/api/projects','projects'),
  ]).then(([roster,inbox,items])=>{
    if(epoch!==generation||getRegisteredAccountId()!==id)return;
    teams=roster??teams;invitations=inbox??invitations;projects=items??projects;
    error=failure;
    ready ||= !failure;
  }).catch(issue=>{
    if(epoch===generation&&getRegisteredAccountId()===id)resetTeamData(issue.message);
  }).finally(()=>{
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
export async function getTeamInvitations(id:string):Promise<TeamInvitation[]>{
  const result=await request(`/api/teams/${encodeURIComponent(id)}/invitations`);
  if(!Array.isArray(result.invitations))throw Error('團隊資料格式錯誤。');
  return result.invitations;
}
export async function getProjectInvitations(id: string): Promise<ProjectInvitation[]> {
  const result = await request(`/api/projects/${encodeURIComponent(id)}/invitations`);
  if (!Array.isArray(result.invitations)) throw Error('專案邀請資料格式錯誤。');
  return result.invitations;
}
export async function getProjectInvitationInbox(): Promise<ProjectInvitation[]> {
  const result = await request('/api/project-invitations');
  if (!Array.isArray(result.invitations)) throw Error('專案邀請資料格式錯誤。');
  return result.invitations;
}
export function makeTeamId() { return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
