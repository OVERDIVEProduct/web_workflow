import { useCallback, useEffect, useRef, useState } from 'react';
import { useConfirmAction } from '../../components/ui/ConfirmAction';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import { getProjectInvitationInbox, mutateProject, type ProjectInvitation } from './teamStore';
import { usePendingTeamInvitations } from './useTeamData';
import { metadataChanged } from '../workflow/api/metadataEvents';
import { requestFailureKey } from '../errors/requestFailure';

export default function ProjectInvitationInbox() {
  const { language } = usePreferences();
  const { confirm, confirmation } = useConfirmAction();
  const [invitations, setInvitations] = useState<ProjectInvitation[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = usePendingTeamInvitations(invitations);
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const items = await getProjectInvitationInbox();
      if (current !== request.current) return;
      setInvitations(items);
      setError('');
    } catch (issue) {
      if (current !== request.current) return;
      setInvitations([]);
      setError(t(language, requestFailureKey(issue)));
    }
  }, [language]);
  useEffect(() => {
    void load();
    window.addEventListener('focus', load);
    window.addEventListener(metadataChanged, load);
    return () => {
      ++request.current;
      window.removeEventListener('focus', load);
      window.removeEventListener(metadataChanged, load);
    };
  }, [load]);

  async function respond(invitation: ProjectInvitation, decision: 'accept' | 'reject') {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await mutateProject(`/api/project-invitations/${encodeURIComponent(invitation.id)}/${decision}`, 'POST', { expectedRole: invitation.role });
      await load();
      setNotice(t(language, decision === 'accept' ? 's26ProjectInvitationAccepted' : 's26ProjectInvitationRejected'));
    } catch (issue) {
      const status = (issue as { status?: number }).status;
      if (status === 404 || status === 410 || status === 409) {
        setNotice(t(language, status === 409 ? 's26NewerInvitation' : 'requestInvitationGone'));
        await load();
      } else {
        setError(t(language, requestFailureKey(issue, true)));
      }
    } finally { setBusy(false); }
  }

  if (!pending.length && !error && !notice) return null;
  return <section className="panel s26-project-inbox" aria-label={t(language, 's26ProjectInvitationInbox')}>
    <h3>{t(language, 's26ProjectInvitationInbox')}</h3>
    {pending.map(invitation => <div className="team-toolbar" key={invitation.id}>
      <span>{invitation.projectName || t(language, 'project')} · {invitation.email} · {t(language, invitation.role === '編輯者' ? 'roleEditor' : 'roleViewer')}
        {invitation.expiresAt ? ` · ${t(language, 'expiresAt')} ${new Date(invitation.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW')}` : ' · ' + t(language, 'neverExpires')}</span>
      <button type="button" className="team-secondary" disabled={busy} onClick={() => void respond(invitation, 'accept')}>{t(language, 'accept')}</button>
      <button type="button" className="team-secondary" disabled={busy} onClick={() => confirm({
        title: t(language, 'reject'), detail: invitation.projectName || invitation.email,
        label: t(language, 'reject'), execute: () => void respond(invitation, 'reject'),
      })}>{t(language, 'reject')}</button>
    </div>)}
    {confirmation}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error} <button type="button" className="team-secondary" onClick={() => void load()}>{t(language, 'retry')}</button></p>}
  </section>;
}
