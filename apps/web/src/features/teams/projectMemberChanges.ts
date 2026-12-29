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

// An inherited member has no grant row. Looking only at memberGrants would let
// the invite form silently replace their team role with its default (viewer).
export function projectRecipientIssue(
  address: string, project: Project, team: Team, snapshot: ReturnType<typeof memberSnapshot>,
  currentId: string | null, rejoiningId?: string,
) {
  const email = address.trim().toLowerCase();
  if (!email) return;
  const member = snapshot.roster.get(email);
  const existing = snapshot.initial.find(grant => grant.email.toLowerCase() === email);
  const id = member?.userId ?? existing?.userId;
  if ((id && id === project.ownerUserId) || email === project.ownerEmail?.trim().toLowerCase()) return 's26ProjectOwnerDuplicate';
  if ((id && id === team.ownerUserId) || email === team.ownerEmail?.trim().toLowerCase()) return 's26TeamOwnerDuplicate';
  if (id && id === currentId) return 'boardInviteSelf';
  if (existing?.role === 'blocked') {
    if (existing.userId !== rejoiningId || (member && project.privacy !== 'Private')) return 's26ProjectRemovedDuplicate';
    return;
  }
  if (existing) return 'memberAlreadyInProject';
  if (member && project.privacy !== 'Private') return 's26ProjectInheritedDuplicate';
}

// The diff interprets omitted rows as a request to restore inheritance. Scope
// both sides to one person so a save can never clear someone else's grant.
export function projectMemberEdit(initial: ProjectGrant[], member: ManagedMember, role: ManagedMember['role']) {
  return projectMemberChanges(initial.filter(item => item.userId === member.userId), [{ ...member, role }]);
}

// Inherited rows are display-only until a role or exclusion is explicitly saved.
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
