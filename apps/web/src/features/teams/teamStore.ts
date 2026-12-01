export type Role = '擁有者' | '編輯者' | '檢視者';
export type Member = { email: string; name?: string; role: Role; projectId?: string };
export type Team = { id: string; name: string; owner: string; createdAt: number; members: Member[] };
export type Project = { id: string; teamId: string; name: string; description: string; createdAt: number };
export type TeamData = { teams: Team[]; projects: Project[] };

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
    { id: 'journey', teamId: 'design', name: '使用者旅程', description: '整理使用者研究與流程。', createdAt: 3 },
    { id: 'workflow', teamId: 'design', name: '白板工作流程', description: '協作規劃與節點配置。', createdAt: 2 },
  ],
};

export function readTeamData(): TeamData {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(value?.teams) && Array.isArray(value?.projects)) return value;
  } catch {
    // Keep the preview usable if local storage cannot be read.
  }
  return initial;
}

export function writeTeamData(data: TeamData) {
  localStorage.setItem(key, JSON.stringify(data));
}

export function makeTeamId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
