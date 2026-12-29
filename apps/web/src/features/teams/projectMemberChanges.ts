import type { Project, ProjectGrant, ProjectMemberRole, Team } from './teamStore.ts';

export type ManagedMember = Omit<ProjectGrant, 'userId' | 'role'> & { userId: string | null; name?: string; role: ProjectGrant['role'] | 'inherit' };
export type ProjectMemberChange =
  | { userId: string; expected: Pick<ProjectGrant, 'role' | 'source' | 'membershipVersion'>; role: ProjectMemberRole | null | 'inherit' }
  | { userId: string | null; email: string; membershipVersion: number | null; expected: null; role: ProjectMemberRole | null };

export function memberSnapshot(project: Project, team: Team) {
  const roster = new Map(team.members.map(member => [member.email.trim().toLowerCase(), member]));
  const initial = (project.memberGrants ?? []).map(grant => ({
    ...grant, name: roster.get(grant.email.trim().toLowerCase())?.name ?? grant.name,
  }));
  return { teamId: project.teamId, initial, roster };
}

// Inherited rows are display-only. They never enter either of these lists.
export function projectMemberChanges(initial: ProjectGrant[], draft: ManagedMember[]): ProjectMemberChange[] {
  const changes: ProjectMemberChange[] = [];
  const original = new Set(initial.map(member => member.userId));
  const byId = new Map(draft.map(member => [member.userId, member]));
  for (const { userId, role, source, membershipVersion } of initial) {
    const next = byId.get(userId)?.role ?? 'inherit';
    if (next !== role) changes.push({ userId, expected: { role, source, membershipVersion }, role: next === 'blocked' ? null : next });
  }
  for (const { userId, email, role, membershipVersion } of draft) {
    if ((!userId || !original.has(userId)) && role !== 'inherit') changes.push({ userId, email, role: role === 'blocked' ? null : role, membershipVersion, expected: null });
  }
  return changes;
}
