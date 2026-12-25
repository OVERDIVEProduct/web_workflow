import { useRef, useState } from 'react';
import { useConfirmAction } from '../../components/ui/ConfirmAction';
import TeamDialog from './TeamDialog';
import { mutateTeam, refreshTeamData, type Team, type ProjectMemberRole } from './teamStore';
import { useTeamManagement } from './useTeamData';
import { getRegisteredAccountId } from '../profile/api/registrationApi';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import { sharingFailure, sharingSuccess } from '../workflow/sharingFeedback';

type Props = { team: Team; onClose: () => void; loading: boolean; refreshFailed: boolean };
type Action = 'save' | 'revoke' | 'invite';
const emptyDraft = { email: '', role: '檢視者' as ProjectMemberRole, duration: '7d' };

export default function TeamMembersDialog({ team, onClose, loading, refreshFailed }: Props) {
  const { language } = usePreferences();
  const { confirm, confirmation } = useConfirmAction();
  const [revokingId, setRevokingId] = useState<string>();
  const { members, invitations, failed, checking, unconfirmed, setUnconfirmed } = useTeamManagement(team, loading, onClose);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<Action>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [draft, setDraft] = useState(emptyDraft);
  const path = `/api/teams/${encodeURIComponent(team.id)}`;
  const stale = failed || refreshFailed || unconfirmed;

  async function change(url: string, method: string, body: Record<string, unknown> = {}, action: Action = 'save') {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    setNotice(undefined);
    try {
      await mutateTeam(url, method, body);
      setNotice(action);
      if (action === 'invite') {
        // The user may have started editing the next invitation during the request.
        setDraft(current => current === draft ? emptyDraft : current);
      }
    } catch (issue) {
      const status = (issue as { status?: number }).status;
      if (action === 'invite' && (!status || status >= 500)) {
        setUnconfirmed(true);
      } else {
        setError(sharingFailure(action, issue, language));
        if (status === 403 || status === 404 || status === 409) void refreshTeamData(true);
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function invite() {
    if (invitations.some(i => i.email.toLowerCase() === draft.email.trim().toLowerCase())) {
      setNotice(undefined);
      setError(t(language, 'teamInvitationPending'));
      return;
    }
    await change(`${path}/invitations`, 'POST', draft, 'invite');
  }

  const locked = (m: Team['members'][number]) => !m.userId || m.userId === team.ownerUserId ||
    m.userId === getRegisteredAccountId() || m.role === '擁有者' || ['擁有者','管理員','owner','admin'].includes(m.rawRole ?? '');
  return <TeamDialog title={`${team.name} · ${t(language, 'memberManagement')}`} action={t(language, 'sendInvitation')}
    onClose={onClose} disabled={busy || !draft.email.trim() || unconfirmed} onSubmit={invite} closeOnSubmit={false}>
    <h3>{t(language, 'currentTeamMembers')}</h3>
    <ul className="project-member-list">{members.map(m => <li key={m.userId ?? m.email}>
      <span className="project-member-identity"><strong>{m.name ?? m.email}</strong><small>{m.email}</small></span>
      {locked(m) ? <span>{m.rawRole === 'owner' || m.rawRole === '擁有者' || m.role === '擁有者' ? t(language, 'roleOwner') : m.rawRole === 'admin' || m.rawRole === '管理員' ? t(language, 'roleAdmin') : t(language, m.role === '編輯者' ? 'roleEditor' : 'roleViewer')}</span> : <>
        <select className="field-control" aria-label={t(language, 'teamRoleForEmail', { email: m.email })}
          disabled={busy} value={m.role} onChange={e => void change(`${path}/members/${encodeURIComponent(m.userId!)}`, 'PATCH', { role: e.target.value })}>
          <option value="編輯者">{t(language, 'roleEditor')}</option><option value="檢視者">{t(language, 'roleViewer')}</option>
        </select>
        <button type="button" className="team-secondary" disabled={busy} onClick={() => {
          setRevokingId(undefined);
          confirm({ title: t(language, 'remove'), detail: `${team.name} · ${m.email} — ${t(language, 'teamMemberRemovalWarning')}`,
            label: t(language, 'remove'), execute: () => void change(`${path}/members/${encodeURIComponent(m.userId!)}`, 'DELETE') });
        }}>{t(language, 'remove')}</button>
      </>}
    </li>)}</ul>
    <h3>{t(language, 'pendingInvitations')}</h3>
    <ul>{invitations.map(i => <li key={i.id}>
      {i.email} · {t(language, i.role === '編輯者' ? 'roleEditor' : 'roleViewer')} · {i.expiresAt ? new Date(i.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW') : t(language, 'neverExpires')}{' '}
      <button type="button" className="team-secondary" disabled={busy || failed} onClick={() => {
        setRevokingId(i.id);
        confirm({ title: t(language, 'revokeInvitation'), detail: team.name + ' · ' + i.email,
          label: t(language, 'revoke'), execute: () => void change(`${path}/invitations/${encodeURIComponent(i.id)}`, 'DELETE', {}, 'revoke') });
      }}>{t(language, 'revoke')}</button>
    </li>)}</ul>
    <label>{t(language, 'inviteMemberEmail')}<input className="field-control" type="email" maxLength={254} value={draft.email}
      onChange={e => { setDraft({ ...draft, email: e.target.value }); setError(''); setNotice(undefined); }}/></label>
    <label>{t(language, 'teamRole')}<select className="field-control" value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value as ProjectMemberRole })}>
      <option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option>
    </select></label>
    <label>{t(language, 'invitationDuration')}<select className="field-control" value={draft.duration} onChange={e => setDraft({ ...draft, duration: e.target.value })}>
      {[['24h','duration24h'],['3d','duration3d'],['7d','duration7d'],['30d','duration30d'],['forever','neverExpires']].map(([value,key]) => <option key={value} value={value}>{t(language, key as 'duration24h'|'duration3d'|'duration7d'|'duration30d'|'neverExpires')}</option>)}
    </select></label>
    {(!revokingId || invitations.some(i => i.id === revokingId)) && confirmation}
    {notice && !stale && <p role="status">{sharingSuccess(notice, language)}</p>}
    {error && <p role="alert">{error}</p>}
    {stale && <p role="alert">
      {t(language, unconfirmed ? 'teamInvitationUnconfirmed' : notice ? 'teamChangesSavedRefreshFailed' : 'teamDataRefreshFailed')}{' '}
      <button className="team-secondary" type="button" disabled={checking || busy}
        onClick={() => void refreshTeamData(true)}>{t(language, 'retry')}</button>
    </p>}
  </TeamDialog>;
}
