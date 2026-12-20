import type { Role } from './teamStore';

export default function TeamRoleBadge({ role, scope }: { role?: Role; scope: '團隊' | '專案' }) {
  if (!role) return null;
  return <span className="team-role-badge" data-role={role} title={`你的${scope}角色：${role}`}>{role}</span>;
}
