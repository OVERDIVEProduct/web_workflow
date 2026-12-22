import type { Role } from './teamStore';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';

export default function TeamRoleBadge({ role, scope }: { role?: Role; scope: 'team' | 'project' }) {
  const { language } = usePreferences();
  if (!role) return null;
  const roleKey = role === '擁有者' ? 'roleOwner' : role === '編輯者' ? 'roleEditor' : 'roleViewer';
  return <span className="team-role-badge" data-role={role} title={t(language, 'yourRole', { scope: t(language, scope === 'team' ? 'team' : 'project'), role: t(language, roleKey) })}>{t(language, roleKey)}</span>;
}
