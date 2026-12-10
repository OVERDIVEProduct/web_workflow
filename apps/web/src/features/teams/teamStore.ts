import { getRegisteredAccountId } from '../profile/api/registrationApi';

export type Role = '擁有者' | '編輯者' | '檢視者';
export type Member = { email: string; name?: string; role: Role; projectId?: string; teamNote?: string };
export type TeamPrivacy = 'Workspace' | 'Private';
export type ProjectPrivacy = 'Public' | 'Private';
export type ProjectPriority = 'high' | 'medium' | 'low' | null;
export type ProjectMemberRole = Extract<Role, '編輯者' | '檢視者'>;
export type ExternalProjectMember = { email: string; role: ProjectMemberRole };
export type Team = { id: string; name: string; owner: string; ownerEmail?: string; createdAt: number; members: Member[]; privacy?: TeamPrivacy; description?: string };
export type Project = { id: string; teamId: string; name: string; description: string; createdAt: number; ownerEmail?: string; privacy?: ProjectPrivacy; priority: ProjectPriority; authorizedMemberEmails?: string[]; authorizedMemberRoles?: Record<string, ProjectMemberRole>; externalMembers?: ExternalProjectMember[] };
export type TeamInvitation = { id: string; teamId: string; email: string; role?: ProjectMemberRole; createdAt: number; status: 'pending' };
export type TeamData = { teams: Team[]; projects: Project[]; invitations?: TeamInvitation[] };

const key = 'overdrive:team-preview';
const initial: TeamData = {
  teams: [
    { id: 'design', name: '產品設計團隊', owner: 'connor', createdAt: 2, members: [
      { name: 'connor', email: 'owner@example.invalid', role: '擁有者' },
      { name: '設計協作者', email: 'editor@example.invalid', role: '編輯者' },
    ] },
    { id: 'research', name: '使用者研究團隊', owner: '研究協作者', createdAt: 1, members: [] },
  ],
  projects: [
    { id: 'journey', teamId: 'design', name: '使用者旅程', description: '整理使用者研究與流程。', createdAt: 3, priority: null },
    { id: 'workflow', teamId: 'design', name: '白板工作流程', description: '協作規劃與節點配置。', createdAt: 2, priority: null },
  ],
};

const empty: TeamData = { teams: [], projects: [], invitations: [] };

function storageKey() {
  const accountId = getRegisteredAccountId();
  return accountId ? `${key}:account:${accountId}` : key;
}

export function readTeamData(): TeamData {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey()) ?? 'null');
    if (Array.isArray(value?.teams) && Array.isArray(value?.projects)) return {
      teams: value.teams.map((team: Team) => ({ ...team, privacy: team.privacy ?? 'Workspace', members: Array.isArray(team.members) ? team.members : [] })),
      projects: value.projects.map((project: Project) => ({ ...project, privacy: project.privacy ?? 'Public', priority: project.priority ?? null, authorizedMemberEmails: project.authorizedMemberEmails ?? [], authorizedMemberRoles: project.authorizedMemberRoles ?? {}, externalMembers: project.externalMembers ?? [] })),
    invitations: Array.isArray(value.invitations) ? value.invitations : [],
    };
  } catch {
    // Keep the preview usable if local storage cannot be read.
  }
  return getRegisteredAccountId() ? empty : initial;
}

export function writeTeamData(data: TeamData) {
  localStorage.setItem(storageKey(), JSON.stringify(data));
}

export function makeTeamId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
