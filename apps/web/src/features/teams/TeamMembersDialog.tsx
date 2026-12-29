import { useRef, useState } from 'react';
import { useConfirmAction } from '../../components/ui/ConfirmAction';
import TeamDialog from './TeamDialog';
import { mutateTeam, refreshTeamData, type Team, type ProjectMemberRole } from './teamStore';
import { useTeamManagement } from './useTeamData';
import { getRegisteredAccountId } from '../profile/api/registrationApi';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import { sharingFailure, sharingSuccess } from '../workflow/sharingFeedback';
import UserAvatar from '../../components/ui/UserAvatar';
import MemberActionMenu, { InvitationActions } from './MemberActionMenu';
import MemberGroup from './MemberGroup';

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
  const [tab, setTab] = useState<'members' | 'invitations'>('members');
  const [query, setQuery] = useState('');
  const [showInvite, setShowInvite] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  const [editingRole, setEditingRole] = useState<ProjectMemberRole>('檢視者');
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
      return true;
    } catch (issue) {
      const status = (issue as { status?: number }).status;
      if (action === 'invite' && (!status || status >= 500)) {
        setUnconfirmed(true);
      } else {
        setError(sharingFailure(action, issue, language));
        if (status === 403 || status === 404 || status === 409) void refreshTeamData(true);
      }
      return false;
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
    if (await change(`${path}/invitations`, 'POST', draft, 'invite')) {
      setShowInvite(false);
      setQuery('');
      setTab('invitations');
    }
  }

  const locked = (m: Team['members'][number]) => !m.userId || m.userId === team.ownerUserId ||
    m.userId === getRegisteredAccountId() || m.role === '擁有者' || ['擁有者','管理員','owner','admin'].includes(m.rawRole ?? '');
  const matching = (email: string, name?: string) => `${email} ${name ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const visibleMembers = members.filter(m => matching(m.email, m.name));
  const visibleInvitations = invitations.filter(i => matching(i.email));
  return <TeamDialog memberList title={`${team.name} · ${t(language, 'memberManagement')}`}
    action={t(language, showInvite ? 'sendInvitation' : 'inviteMember')}
    onClose={onClose} disabled={busy || unconfirmed || (showInvite && !draft.email.trim())}
    onSubmit={() => showInvite ? invite() : setShowInvite(true)} closeOnSubmit={false}>
    <div className="s26-intro">
      <p className="notice">{t(language, 's26TeamInheritanceNotice')}</p>
      {!showInvite && <button type="button" className="primary-button" data-s26-invite disabled={busy || unconfirmed}
        onClick={() => setShowInvite(true)}>{t(language, 'inviteMember')}</button>}
    </div>
    {showInvite && <div className="s26-member-invite">
      <h3>{t(language, 'inviteMember')}</h3>
      <label>{t(language, 'inviteMemberEmail')}<input className="field-control" type="email" maxLength={254} value={draft.email}
        onChange={e => { setDraft({ ...draft, email: e.target.value }); setError(''); setNotice(undefined); }}/></label>
      <label>{t(language, 'teamRole')}<select className="field-control" value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value as ProjectMemberRole })}>
        <option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option>
      </select></label>
      <label>{t(language, 'invitationDuration')}<select className="field-control" value={draft.duration} onChange={e => setDraft({ ...draft, duration: e.target.value })}>
        {[['24h','duration24h'],['3d','duration3d'],['7d','duration7d'],['30d','duration30d'],['forever','neverExpires']].map(([value,key]) => <option key={value} value={value}>{t(language, key as 'duration24h'|'duration3d'|'duration7d'|'duration30d'|'neverExpires')}</option>)}
      </select></label>
      <div className="team-toolbar">
        <button type="submit" className="primary-button" disabled={busy || unconfirmed || !draft.email.trim()}>{t(language, 'sendInvitation')}</button>
        <button type="button" className="team-secondary" onClick={() => setShowInvite(false)}>{t(language, 'cancel')}</button>
      </div>
    </div>}
    <div className="s26-toolbar">
    <div className="s26-member-tabs" role="tablist" aria-label={t(language, 'memberManagement')}>
      <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => {setQuery('');setTab('members');}}>{t(language, 's26MemberTab')} · {members.length}</button>
      <button type="button" role="tab" aria-selected={tab === 'invitations'} onClick={() => {setQuery('');setTab('invitations');}}>{t(language, 'pendingInvitations')} · {invitations.length}</button>
    </div>
    <input className="field-control s26-member-search" type="search" value={query}
      aria-label={t(language, 's26SearchMembers')} placeholder={t(language, 's26SearchMembers')}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
      onChange={event => setQuery(event.target.value)} />
    </div>
    {tab === 'members' && !visibleMembers.length && <p className="notice">{t(language, 's26NoMatches')}</p>}
    {tab === 'members' && <MemberGroup kind="team" count={visibleMembers.length} query={query} standalone>
      <ul className="project-member-list s26-member-list">{visibleMembers.map(m => <li key={m.userId ?? m.email}>
      <UserAvatar className="team-avatar" kind="member" identity={m.userId || m.email.toLowerCase()} width={36} height={36} alt="" />
      <span className="project-member-identity"><strong>{m.name ?? m.email}</strong><small>{m.email}</small></span>
      {editingId === m.userId && !locked(m) ? <div className="s26-member-edit">
        <select className="field-control" aria-label={t(language, 'teamRoleForEmail', { email: m.email })}
          disabled={busy} value={editingRole} onChange={event => setEditingRole(event.target.value as ProjectMemberRole)}>
          <option value="編輯者">{t(language, 'roleEditor')}</option><option value="檢視者">{t(language, 'roleViewer')}</option>
        </select>
        <button type="button" className="team-secondary" disabled={busy} onClick={() => {
          void change(`${path}/members/${encodeURIComponent(m.userId!)}`, 'PATCH', { role: editingRole }).then(ok => { if (ok) setEditingId(undefined); });
        }}>{t(language, 'save')}</button>
        <button type="button" className="team-secondary" onClick={() => setEditingId(undefined)}>{t(language, 'cancel')}</button>
      </div> : <span className="s26-member-role">{m.rawRole === 'owner' || m.rawRole === '擁有者' || m.role === '擁有者' ? t(language, 'roleOwner') : m.rawRole === 'admin' || m.rawRole === '管理員' ? t(language, 'roleAdmin') : t(language, m.role === '編輯者' ? 'roleEditor' : 'roleViewer')}</span>}
      {!locked(m) && <MemberActionMenu label={t(language, 'teamMoreOptions', { name: m.name ?? m.email })} disabled={busy}
        actions={[
          { label: t(language, 's26EditPermission'), onSelect: () => { setEditingId(m.userId); setEditingRole(m.role as ProjectMemberRole); } },
          { label: t(language, 's26RemoveMember'), danger: true, onSelect: () => {
            setRevokingId(undefined);
            confirm({ title: t(language, 's26RemoveMember'), detail: `${team.name} · ${m.email} — ${t(language, 'teamMemberRemovalWarning')}`,
              label: t(language, 's26RemoveMember'), execute: () => void change(`${path}/members/${encodeURIComponent(m.userId!)}`, 'DELETE') });
          } },
        ]} />}
    </li>)}</ul></MemberGroup>}
    {tab === 'invitations' && (visibleInvitations.length ? <ul className="project-member-list s26-member-list">{visibleInvitations.map(i => <li key={i.id}>
      <UserAvatar className="team-avatar" kind="member" identity={i.email.toLowerCase()} width={36} height={36} alt="" />
      <span className="project-member-identity"><strong>{i.email}</strong><small>{i.expiresAt ? `${t(language, 'expiresAt')} ${new Date(i.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW')}` : t(language, 'neverExpires')}</small></span>
      <InvitationActions key={i.role} email={i.email} role={i.role ?? '檢視者'} disabled={busy || failed}
        onSave={async role => !!await change(`${path}/invitations/${encodeURIComponent(i.id)}`, 'PATCH', { role, expectedRole: i.role ?? '檢視者' })}
        onRevoke={() => {
          setRevokingId(i.id);
          confirm({ title: t(language, 'revokeInvitation'), detail: team.name + ' · ' + i.email,
            label: t(language, 'revoke'), execute: () => void change(`${path}/invitations/${encodeURIComponent(i.id)}`, 'DELETE', {}, 'revoke') });
        }} />
    </li>)}</ul> : <p className="notice">{t(language, query.trim() ? 's26NoMatches' : 'noPendingInvitations')}</p>)}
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
