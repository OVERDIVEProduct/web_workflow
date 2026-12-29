import { useState } from 'react';
import FloatingMenu from '../../components/ui/FloatingMenu';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import type { ProjectMemberRole } from './teamStore';

type Action = { label: string; onSelect: () => void; danger?: boolean };

export default function MemberActionMenu({ label, actions, disabled = false }: {
  label: string;
  actions: Action[];
  disabled?: boolean;
}) {
  return <FloatingMenu label={label} disabled={disabled} className="s26-member-menu" panelClassName="s26-member-menu-items"
    items={actions.map(({ label, onSelect, danger }) => ({ label, onSelect, icon: danger ? 'trash' : 'edit' }))} />;
}

export function InvitationActions({ email, role, disabled, onSave, onRevoke }: {
  email: string;
  role: ProjectMemberRole;
  disabled: boolean;
  onSave: (next: ProjectMemberRole) => Promise<boolean>;
  onRevoke: () => void;
}) {
  const { language } = usePreferences();
  const [draft, setDraft] = useState<ProjectMemberRole>();
  if (draft) return <div className="s26-member-edit">
    <small>{t(language, 's26KeepDeadline')}</small>
    <select className="field-control" aria-label={t(language, 's26EditInvitation') + ' · ' + email}
      disabled={disabled} value={draft} onChange={e => setDraft(e.target.value as ProjectMemberRole)}>
      <option value="編輯者">{t(language, 'roleEditor')}</option>
      <option value="檢視者">{t(language, 'roleViewer')}</option>
    </select>
    <button type="button" className="team-secondary" disabled={disabled || draft === role}
      onClick={async () => { if (await onSave(draft)) setDraft(undefined); }}>{t(language, 'save')}</button>
    <button type="button" className="team-secondary" disabled={disabled} onClick={() => setDraft(undefined)}>{t(language, 'cancel')}</button>
  </div>;
  return <>
    <span className="s26-member-role">{t(language, role === '編輯者' ? 'roleEditor' : 'roleViewer')}</span>
    <MemberActionMenu disabled={disabled} label={t(language, 'teamMoreOptions', { name: email })} actions={[
      { label: t(language, 's26EditInvitation'), onSelect: () => setDraft(role) },
      { label: t(language, 'revokeInvitation'), danger: true, onSelect: onRevoke },
    ]} />
  </>;
}
