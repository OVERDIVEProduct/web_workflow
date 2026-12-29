import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkBoardRegistration,
  decideAccess,
  fetchBoardSharing,
  invitationEmail,
  inviteBoardGuest,
  revokeBoardGuest,
  updateBoardGuest,
  updateBoardSharing,
  type BoardSharing,
  type BoardInviteDuration,
  type Member,
  type Permission,
} from '../api/boardSharing';
import { metadataChanged } from '../api/metadataEvents';
import { boardInviteFailure, boardRecipientIssue, sharingFailure, sharingSuccess, type SharingAction } from '../sharingFeedback';
import { accountChanged, getRegisteredAccountId } from '../../profile/api/registrationApi';
import { getAccountSession } from '../../profile/accountSessionStore';
import { ROUTES } from '../../../app/routes';
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';
import { useConfirmAction } from '../../../components/ui/ConfirmAction';
import UserAvatar from '../../../components/ui/UserAvatar';
import MemberActionMenu, { InvitationActions } from '../../teams/MemberActionMenu';
import MemberGroup, { RemovedMembersLink } from '../../teams/MemberGroup';
import { useUnexpiredInvitations } from '../../teams/useTeamData';
import './sharing.css';

function Person({ person, detail, warning }: { person: Member; detail?: string; warning?: string }) {
  return (
    <span className="share-person">
      <UserAvatar kind="member" identity={person.userId || person.email.toLowerCase()} src={person.avatar}
        boardViewer={getRegisteredAccountId() ?? undefined} width={36} height={36} alt="" />
      <span>
        <strong>{person.name || person.email}</strong>
        <small>{person.email}</small>
        {detail && <small>{detail}</small>}
        {warning && <strong>{warning}</strong>}
      </span>
    </span>
  );
}

type SharingProps = {
  boardId: string;
  boardName?: string;
  reviewRequestId?: string;
  onClose: () => void;
};

type RoleEdit = { id: string; draft: Permission | '' } & (
  | { kind: 'member'; version: string }
  | { kind: 'guest'; original: Permission }
);

export default function BoardSharingDialog(props: SharingProps) {
  return <SharingSettings key={props.boardId} {...props} />;
}

function SharingSettings({ boardId, boardName: initialName, reviewRequestId, onClose }: SharingProps) {
  const { language } = usePreferences();
  const [showInvite, setShowInvite] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const reviewRow = useRef<HTMLDivElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const located = useRef(false);
  const { confirm, confirmation } = useConfirmAction();
  const [revokeDeadline, setRevokeDeadline] = useState<string | null>();
  const [principal] = useState(() => getRegisteredAccountId() ?? '');
  const [sharing, setSharing] = useState<BoardSharing>();
  const [loadError, setLoadError] = useState('');
  const boardName = sharing?.boardName ?? (loadError ? undefined : initialName);
  const [duration, setDuration] = useState<BoardInviteDuration>('7d');
  const [permission, setPermission] = useState<Permission>('檢視者');
  const [address, setAddress] = useState('');
  const email = invitationEmail(address);
  const [showInvalid, setShowInvalid] = useState(false);
  const [check, setCheck] = useState<{ email: string; status: 'registered' | 'unregistered' | 'error' }>();
  const registration = check?.email === email ? check.status : undefined;
  const [manual, setManual] = useState(false);
  const [tab, setTab] = useState<'members' | 'invitations' | 'requests' | 'removed'>(reviewRequestId ? 'requests' : 'members');
  const [editing, setEditing] = useState<RoleEdit>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const epoch = useRef(0);
  const boardUrl = new URL(ROUTES.workflow(boardId), window.location.origin).href;
  // Keep the original role/version until save, including across metadata refreshes.
  const staleEdit = editing && sharing && (editing.kind === 'member'
    ? sharing.version !== editing.version
    : !sharing.guests.some(g => g.id === editing.id && g.status === '已接受' && g.permission === editing.original));
  useEffect(() => {
    if (!busy && staleEdit) {
      setEditing(undefined);
      setNotice('');
      setError(t(language, 'boardMemberConflict'));
    }
  }, [busy, staleEdit, language]);
  const reload = useCallback(async () => {
    const ticket = ++epoch.current;
    try {
      const data = await fetchBoardSharing(boardId, principal);
      if (ticket !== epoch.current) return;
      setSharing(data);
      setLoadError('');
    } catch (issue) {
      if (ticket !== epoch.current) return;
      setSharing(undefined);
      confirm(undefined);
      setLoadError((issue as { status?: number })?.status === 403
        ? t(language, 'boardSharingDenied')
        : issue instanceof Error ? issue.message : t(language, 'shareSettingsLoadFailed'));
    }
  }, [boardId, principal, confirm, language]);
  useEffect(() => {
    ref.current?.showModal();
    void reload();
    const refresh = () => {
      if (!pending.current) void reload();
    };
    window.addEventListener(metadataChanged, refresh);
    return () => {
      ++epoch.current;
      window.removeEventListener(metadataChanged, refresh);
    };
  }, [reload]);
  useEffect(() => {
    if (!reviewRequestId || !sharing || located.current) return;
    // Only move focus on entry. A background refresh must not interrupt a review.
    const target = reviewRow.current ?? reviewHeading.current;
    if (target) {
      located.current = true;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center' });
    }
  }, [reviewRequestId, sharing]);
  useEffect(() => {
    const close = () => {
      if (getRegisteredAccountId() !== principal) onClose();
    };
    window.addEventListener(accountChanged, close);
    window.addEventListener('storage', close);
    return () => {
      window.removeEventListener(accountChanged, close);
      window.removeEventListener('storage', close);
    };
  }, [principal, onClose]);
  const canCheck = showInvite && !!sharing && !!principal;
  useEffect(() => {
    if (!canCheck || !email || registration) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const registered = await checkBoardRegistration(boardId, email, principal, signal);
        if (!signal.aborted) setCheck({ email, status: registered ? 'registered' : 'unregistered' });
      } catch (issue) {
        if (signal.aborted) return;
        const status = (issue as { status?: number })?.status;
        if (status === 401 || status === 403) {
          ++epoch.current;
          setSharing(undefined);
          confirm(undefined);
          setLoadError(t(language, status === 403 ? 'boardSharingDenied' : 'accountSessionChanged'));
        } else setCheck({ email, status: 'error' });
      }
    }, 600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [boardId, email, principal, registration, canCheck, confirm, language]);

  function changeAddress(value: string) {
    if (invitationEmail(value) !== email) setCheck(undefined);
    setAddress(value);
    setShowInvalid(false);
    setNotice('');
    setError('');
  }
  async function run(task: () => Promise<unknown>, action: SharingAction = 'save') {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
      if (action === 'invite') {
        changeAddress('');
        setPermission('檢視者');
        setDuration('7d');
        setShowInvite(false);
        setQuery('');
        setTab('invitations');
      }
      setNotice(sharingSuccess(action, language));
      return true;
    } catch (issue) {
      if (action === 'invite') {
        if (issue instanceof Error && issue.message === '此 Email 尚未註冊，請對方先完成註冊。')
          setCheck({ email, status: 'unregistered' });
        setError(boardInviteFailure(issue, language));
      } else if ((issue as { status?: number })?.status === 409 &&
          (action === 'update' || action === 'remove' || action === 'revoke')) {
        setEditing(undefined);
        setError(t(language, action === 'revoke' || tab === 'invitations' ? 's26NewerInvitation' : 'boardMemberConflict'));
      } else setError(sharingFailure(action, issue, language));
      return false;
    } finally {
      await reload();
      pending.current = false;
      setBusy(false);
    }
  }
  function verify(title: string, who: string, label: string, task: () => Promise<unknown>, action?: SharingAction, expiresAt?: string | null) {
    setRevokeDeadline(expiresAt);
    confirm({ title, detail: `「${boardName}」 · ${who}`, label, execute: () => void run(task, action) });
  }
  const restricted = sharing?.accessMode === '僅限指定成員';
  function submitInvitation() {
    if (pending.current || !sharing) return;
    setError('');
    setNotice('');
    if (!email) {
      setShowInvalid(true);
      emailInput.current?.focus();
      return;
    }
    // The inline status also covers the debounce interval, failures and retries.
    if (registration !== 'registered') return;
    const session = getAccountSession();
    const ownEmail = session.status === 'member' && session.profile.id === principal ? session.profile.email : undefined;
    const issue = boardRecipientIssue(email, ownEmail, sharing);
    if (issue) {
      setError(t(language, issue));
      return;
    }
    void run(() => inviteBoardGuest(boardId, email, permission, duration, principal), 'invite');
  }
  function registrationMessage() {
    if (!email) return showInvalid ? t(language, address.trim() ? 'validEmailRequired' : 'boardInviteEmailRequired') : '';
    if (registration === 'registered') return t(language, 'boardInviteRegistered');
    if (registration === 'unregistered') return t(language, 'memberEmailUnregistered');
    if (registration === 'error') return t(language, 'boardInviteCheckFailed');
    return t(language, 'boardInviteChecking');
  }
  function saveRule(id: string, allow: boolean, role?: Permission | 'blocked', mode = sharing!.accessMode) {
    const data = sharing!;
    const ids = new Set(data.allowedMemberIds);
    if (allow && role !== 'blocked') ids.add(id);
    else ids.delete(id);
    const rules = data.memberPermissions.filter((p) => p.userId !== id);
    if (role)
      rules.push({ userId: id, email: data.members.find((m) => m.userId === id)?.email ?? '', permission: role });
    return updateBoardSharing(
      boardId,
      { accessMode: mode, allowedMemberIds: [...ids], memberPermissions: rules, version: data.version },
      principal,
    );
  }
  const choices = (
    <>
      <option value="檢視者">{t(language, 'roleViewer')}</option>
      <option value="編輯者">{t(language, 'roleEditor')}</option>
    </>
  );
  const date = (value: string) => new Date(value).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW');
  function roleEditor(edit: RoleEdit, label: string, original: Permission | '', save: (value: Permission | '') => Promise<void>, inherited?: string) {
    return <div className="s26-member-edit">
      <select aria-label={label} value={edit.draft}
        onChange={e => setEditing({ ...edit, draft: e.target.value as Permission | '' })}>
        {inherited && <option value="">{inherited}</option>}
        {choices}
      </select>
      <button type="button" className="team-secondary" disabled={staleEdit || edit.draft === original}
        onClick={() => void run(async () => {
          await save(edit.draft);
          setEditing(undefined);
        }, 'update')}>{t(language, 'save')}</button>
      <button type="button" className="team-secondary" onClick={() => setEditing(undefined)}>{t(language, 'cancel')}</button>
    </div>;
  }
  function guestRow(g: BoardSharing['guests'][number]) {
    const waiting = g.status === '待接受';
    const label = t(language, waiting ? 'revokeInvitation' : 's26RemoveMember');
    const name = g.name || g.email;
    const remove = () => verify(
      label, name + ' · ' + g.email + (waiting ? '' : ' — ' + t(language, 's26GuestRemoval')), label,
      () => revokeBoardGuest(boardId, g.id, principal, g.status, g.permission), waiting ? 'revoke' : 'remove',
      waiting ? g.expiresAt : undefined,
    );
    const update = (next: Permission) => updateBoardGuest(boardId, g.id, next, principal, g.status, g.permission);
    if (waiting) return <div className="share-row" key={g.id}>
      <Person person={g} detail={g.expiresAt ? t(language, 'expiresAt') + ' ' + date(g.expiresAt) : t(language, 'neverExpires')} />
      <InvitationActions key={g.permission} email={g.email} role={g.permission} disabled={busy}
        onSave={next => run(() => update(next), 'update')} onRevoke={remove} />
    </div>;
    const editingGuest = editing?.kind === 'guest' && editing.id === g.id;
    return <div className="share-row" key={g.id}>
      <Person person={g} />
      {editingGuest
        ? roleEditor(editing, t(language, 'boardPermissionForEmail', { email: g.email }), g.permission,
            value => update(value || g.permission))
        : <span className="s26-member-role">{upperRoleLabel(g.permission)}</span>}
      {sharing?.teamId && <span className="s26-role-source">{t(language, 's26Individual')}</span>}
      {!editingGuest && <MemberActionMenu label={t(language, 'teamMoreOptions', { name })} disabled={busy} actions={[
        { label: t(language, 's26EditPermission'), onSelect: () =>
          setEditing({ kind: 'guest', id: g.id, original: g.permission, draft: g.permission }) },
        { label, danger: true, onSelect: remove },
      ]} />}
    </div>;
  }
  function roleLabel(value?: string | null) {
    if (value === 'owner') return t(language, 'roleOwner');
    if (value === 'editor' || value === 'guest-editor') return t(language, 'roleEditor');
    if (value === 'viewer' || value === 'guest-viewer') return t(language, 'roleViewer');
    return t(language, 's26NoAccess');
  }
  function upperRoleLabel(value?: string | null) {
    if (value === '擁有者' || value === 'owner') return t(language, 'roleOwner');
    if (value === '編輯者' || value === 'editor') return t(language, 'roleEditor');
    if (value === '檢視者' || value === 'viewer') return t(language, 'roleViewer');
    return t(language, 's26RemovedMembers');
  }
  useEffect(() => {
    if (!notice || busy || loadError) return;
    const timer = setTimeout(() => setNotice(''), 2500);
    return () => clearTimeout(timer);
  }, [notice, busy, loadError]);
  const waiting = useUnexpiredInvitations(sharing?.guests.filter((g) => g.status === '待接受') ?? []);
  const accepted = sharing?.guests.filter((g) => g.status === '已接受') ?? [];
  const removedIds = new Set(sharing?.memberPermissions.filter(rule => rule.permission === 'blocked').map(rule => rule.userId) ?? []);
  const activeMembers = sharing?.members.filter(member => !removedIds.has(member.userId)) ?? [];
  const removedMembers = sharing?.members.filter(member => removedIds.has(member.userId)) ?? [];
  const matching = (person: { name?: string; email: string }) => `${person.name ?? ''} ${person.email}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const filteredMembers = activeMembers.filter(matching);
  const visibleGuests = accepted.filter(matching);
  const groups = sharing?.teamId ? [
    { kind: 'team', rows: filteredMembers.filter(m => m.teamMember !== false), guests: [] },
    { kind: 'outside', rows: filteredMembers.filter(m => m.teamMember === false), guests: visibleGuests },
  ] as const : [{ kind: 'personal', rows: filteredMembers, guests: visibleGuests }] as const;
  const ruleByMember = new Map(sharing?.memberPermissions.map(rule => [rule.userId, rule.permission]));
  const allowed = new Set(sharing?.allowedMemberIds);
  const inheritedSource = sharing?.projectId ? 's26SourceProject' : 'inheritedFromTeam';
  return (
    <dialog
      ref={ref}
      className="board-dialog board-sharing-dialog"
      aria-labelledby="board-sharing-title"
      onCancel={onClose}
    >
      <div className="section-heading">
        <h2 id="board-sharing-title">
          {t(language, 's26ShareTitle')}{boardName && ' · ' + boardName}
        </h2>
        <button className="icon-control" aria-label={t(language, 'close')} onClick={onClose}>
          ×
        </button>
      </div>
      {sharing ? (
        <fieldset className="share-content" disabled={busy}>
          <div className="s26-intro">
            <p className="notice">{t(language, !sharing.teamId ? 's26PersonalNotice' : restricted ? 's26AutoSave'
              : sharing.projectId ? 's26BoardInheritanceNotice' : 's26BoardTeamNotice')}</p>
            <button type="button" className="primary-button" data-s26-invite aria-expanded={showInvite}
              onClick={() => setShowInvite(!showInvite)}>{t(language, showInvite ? 'cancel' : 'inviteMember')}</button>
          </div>
          {showInvite && <>
          <form
            className="share-invite"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submitInvitation();
            }}
          >
            <label>
              {t(language, 's26EmailLabel')}
              <input
                ref={emailInput}
                className="field-control"
                type="email"
                required
                autoComplete="off"
                placeholder={t(language, 's26FullEmail')}
                aria-describedby="board-invite-status"
                aria-invalid={showInvalid}
                value={address}
                maxLength={254}
                onChange={(e) => changeAddress(e.target.value)}
                onBlur={() => { if (address.trim() && !email) setShowInvalid(true); }}
              />
            </label>
            <label>
              {t(language, 's26Role')}
              <select
                className="field-control"
                value={permission}
                onChange={(e) => setPermission(e.target.value as Permission)}
              >
                {choices}
              </select>
            </label>
            <label>
              {t(language, 'invitationDuration')}
              <select
                className="field-control"
                value={duration}
                onChange={(e) => setDuration(e.target.value as BoardInviteDuration)}
              >
                <option value="24h">{t(language, 'duration24h')}</option>
                <option value="3d">{t(language, 'duration3d')}</option>
                <option value="7d">{t(language, 'duration7d')}</option>
                <option value="30d">{t(language, 'duration30d')}</option>
                <option value="forever">{t(language, 'neverExpires')}</option>
              </select>
            </label>
            <button type="submit" className="primary-button">
              {t(language, 'sendInvitation')}
            </button>
            <div className="share-email-status">
              <span id="board-invite-status" role="status">{registrationMessage()}</span>
              {registration === 'error' && (
                <button type="button" className="team-secondary" onClick={() => setCheck(undefined)}>
                  {t(language, 'boardInviteCheckAgain')}
                </button>
              )}
            </div>
          </form>
          <p className="notice">{t(language, 'boardInviteDurationNotice')}</p>
          </>}
          {sharing.teamId && restricted && (
            <div className="share-mode">
              <strong>{t(language, 's26LegacyRestrictedBoardNotice')}</strong>
              {(['團隊成員皆可存取', '僅限指定成員'] as const).map((mode) => (
                <label key={mode}>
                  <input
                    type="radio"
                    name="board-access-mode"
                    checked={sharing.accessMode === mode}
                    onChange={() => {
                      const task = () => saveRule('', false, undefined, mode);
                      if (mode === '僅限指定成員')
                        verify(
                          t(language, 'specifiedMembersOnly'),
                          t(language, 's26SpecifiedWarning'),
                          t(language, 'specifiedMembersOnly'),
                          task,
                        );
                      else void run(task);
                    }}
                  />
                  {t(language, mode === '僅限指定成員' ? 'specifiedMembersOnly' : 'allTeamMembersAccess')}
                </label>
              ))}
            </div>
          )}
          <div className="s26-toolbar">
          <div className="s26-member-tabs" role="tablist" aria-label={t(language, 'share')}>
            <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => {setQuery('');setTab('members');}}>{t(language, 's26MemberTab')} · {activeMembers.length + accepted.length}</button>
            <button type="button" role="tab" aria-selected={tab === 'invitations'} onClick={() => {setQuery('');setTab('invitations');}}>{t(language, 'pendingInvitations')} · {waiting.length}</button>
            <button type="button" role="tab" aria-selected={tab === 'requests'} onClick={() => {setQuery('');setTab('requests');}}>{t(language, 's26AccessRequests')} · {sharing.requests.length}</button>
          </div>
          <input className="field-control s26-member-search" type="search" value={query}
            aria-label={t(language, 's26SearchMembers')} placeholder={t(language, 's26SearchMembers')}
            onChange={event => setQuery(event.target.value)} />
          </div>
          {tab === 'members' && <div className="s26-groups">
          {groups.map(group => <MemberGroup key={group.kind} kind={group.kind} count={group.rows.length + group.guests.length}
            query={query} standalone={group.kind === 'personal'}>
          {group.rows.map((m) => {
            const locked = m.currentRole === 'owner' ? 'boardOwnerPermissionLocked'
              : m.userId === principal ? 'boardSelfPermissionLocked' : undefined;
            const checked = allowed.has(m.userId) || !!locked;
            const restriction = locked ?? (restricted && !checked ? 'boardMemberSelectionRequired' : undefined);
            const editingMember = editing?.kind === 'member' && editing.id === m.userId && !restriction;
            const roleLabelText = t(language, 'boardPermissionForEmail', { email: m.email });
            const rule = ruleByMember.get(m.userId);
            const role = rule === 'blocked' ? undefined : rule;
            const roleText = roleLabel(m.currentRole);
            const source = m.currentRole === 'owner' ? '—' : t(language, role ? 's26Individual' : inheritedSource);
            const explain = () => {
              if (restriction && !pending.current) {
                setNotice('');
                setError(t(language, restriction));
              }
            };
            return (
              <div className="share-row" key={m.userId}>
                {restricted && (
                  <input
                    aria-label={m.email}
                    type="checkbox"
                    aria-disabled={locked ? true : undefined}
                    readOnly={!!locked}
                    checked={checked}
                    onClick={locked ? (event) => { event.preventDefault(); explain(); } : undefined}
                    onKeyDown={locked ? (event) => {
                      if (event.key === 'Enter') { event.preventDefault(); explain(); }
                    } : undefined}
                    onChange={locked ? undefined : (e) =>
                      e.target.checked
                        ? void run(() => saveRule(m.userId, true))
                        : verify(
                            t(language, 's26Unselect'),
                            m.name + ' · ' + m.email,
                            t(language, 'removePermission'),
                            () => saveRule(m.userId, false, 'blocked'),
                          )
                    }
                  />
                )}
                <Person person={m} />
                {editingMember ? (
                  roleEditor(editing, roleLabelText, role ?? '',
                    value => saveRule(m.userId, restricted && checked, value || undefined),
                    t(language, inheritedSource) + ' (' + upperRoleLabel(m.role) + ')')
                ) : restriction ? (
                  <button
                    type="button"
                    className="share-restricted-role"
                    aria-label={roleLabelText}
                    aria-disabled="true"
                    onClick={explain}
                  >
                    {roleText}
                  </button>
                ) : <span className="s26-member-role">{roleText}</span>}
                {sharing.teamId && <span className="s26-role-source">{source}</span>}
                {!locked && !editingMember && <MemberActionMenu label={t(language, 'teamMoreOptions', { name: m.name || m.email })} disabled={busy}
                  actions={[
                    ...(!restriction ? [{ label: t(language, 's26EditPermission'), onSelect: () =>
                      setEditing({ kind: 'member', id: m.userId, version: sharing.version, draft: role ?? '' }) }] : []),
                    { label: t(language, 's26RemoveMember'), danger: true, onSelect: () => verify(
                      t(language, 's26RemoveMember'), `${m.name} · ${m.email} — ${t(language, 's26BoardRemovalWarning')}`,
                      t(language, 's26RemoveMember'), () => saveRule(m.userId, false, 'blocked'), 'remove') },
                  ]} />}
              </div>
            );
          })}
          {group.guests.map(guestRow)}
          </MemberGroup>)}
          {sharing.staleRules.length > 0 && (
            <p>
              {t(language, 'staleMemberRuleNeedsAction', {
                email: sharing.staleRules.map((r) => r.email).join('、'),
              })}
              <button
                className="team-secondary"
                onClick={() => {
                  const stale = new Set(sharing.staleRules.map((r) => r.userId));
                  verify(
                    t(language, 'removeStaleRule'),
                    sharing.staleRules.map((r) => r.email).join('、'),
                    t(language, 'removeStaleRule'),
                    () =>
                      updateBoardSharing(
                        boardId,
                        {
                          version: sharing.version,
                          accessMode: sharing.accessMode,
                          allowedMemberIds: sharing.allowedMemberIds.filter((id) => !stale.has(id)),
                          memberPermissions: sharing.memberPermissions.filter((p) => !stale.has(p.userId)),
                        },
                        principal,
                      ),
                  );
                }}
              >
                {t(language, 'removeStaleRule')}
              </button>
            </p>
          )}
          {!filteredMembers.length && !visibleGuests.length && (
            <p className="notice">{t(language, query.trim() ? 's26NoMatches' : 'noAuthorizedMembers')}</p>
          )}
          <RemovedMembersLink count={removedMembers.length} scope="board" onOpen={() => {setQuery('');setTab('removed');}} />
          </div>}
          {tab === 'removed' && <div className="s26-share-list">
            <h3>{t(language, 's26RemovedMembers')} · {removedMembers.length}</h3>
            {removedMembers.filter(matching).length ? removedMembers.filter(matching).map(m => <div className="share-row" key={m.userId}>
              <Person person={m} detail={t(language, 's26RemovedFromBoard')} />
              <span className="s26-member-role">{t(language, 's26RemovedMembers')}</span>
              <MemberActionMenu label={t(language, 'teamMoreOptions', { name: m.name || m.email })} disabled={busy}
                actions={[{ label: t(language, 's26RestoreParentRole'), onSelect: () => verify(
                  t(language, 's26RestoreMember'),
                  m.email + ' — ' + t(language, 's26RestoreBoardHint', { source: t(language, sharing.projectId ? 'project' : 'team'), role: upperRoleLabel(m.role) }),
                  t(language, 's26RestoreMember'),
                  async () => { await saveRule(m.userId, restricted, undefined); setQuery(''); setTab('members'); }, 'update',
                ) }]} />
            </div>) : <p className="notice">{t(language, 's26NoRemovedMembers')}</p>}
          </div>}
          {tab === 'invitations' && <div className="s26-share-list">
          {waiting.filter(matching).length ? (
            waiting.filter(matching).map(guestRow)
          ) : (
            <p className="notice">{t(language, query.trim() ? 's26NoMatches' : 'noPendingInvitations')}</p>
          )}
          </div>}
          {tab === 'requests' && <div className="s26-share-list">
          <h3 ref={reviewHeading} tabIndex={-1}>
            {t(language, 's26AccessRequests')} · {sharing.requests.length}
          </h3>
          {reviewRequestId && !sharing.requests.some((r) => r.id === reviewRequestId) && !notice && !busy && (
            <p role="status">{t(language, 's26RequestHandled')}</p>
          )}
          {!sharing.requests.some(matching) && !reviewRequestId && <p className="notice">
            {t(language, query.trim() ? 's26NoMatches' : 's26NoRequests')}
          </p>}
          {sharing.requests.filter(matching).map((r) => (
            <div
              className="share-row"
              key={r.id}
              ref={r.id === reviewRequestId ? reviewRow : undefined}
              tabIndex={r.id === reviewRequestId ? -1 : undefined}
            >
              <Person
                person={r}
                warning={r.projectAccessRequired ? t(language, 'boardReviewRestoreProject') : undefined}
                detail={`${roleLabel(r.currentRole)} → ${upperRoleLabel(r.permission)} · ${date(r.createdAt)} ${r.reason}`}
              />
              <button
                className="team-secondary"
                disabled={r.projectAccessRequired}
                onClick={() => void run(() => decideAccess(boardId, principal, r.id, 'approve'), 'approve')}
              >
                {t(language, 's26Approve')}
              </button>
              <button
                className="team-danger"
                onClick={() =>
                  verify(
                    t(language, 's26RejectRequest'),
                    r.name + ' · ' + r.email,
                    t(language, 'reject'),
                    () => decideAccess(boardId, principal, r.id, 'reject'),
                    'reject',
                  )
                }
              >
                {t(language, 'reject')}
              </button>
            </div>
          ))}
          </div>}
          <button
            className="team-secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(boardUrl);
                setNotice(t(language, 'boardLinkCopiedNotice'));
              } catch {
                setManual(true);
              }
            }}
          >
            {t(language, 'copyBoardLink')}
          </button>
          {manual && (
            <input
              aria-label={t(language, 'boardLink')}
              className="field-control"
              value={boardUrl}
              readOnly
              onFocus={(e) => e.currentTarget.select()}
            />
          )}
        </fieldset>
      ) : loadError ? (
        <div className="team-toolbar">
          <p role="alert">{loadError}</p>
          <button className="team-secondary" disabled={busy} onClick={() => void reload()}>
            {t(language, 's26Reload')}
          </button>
        </div>
      ) : (
        <p role="status">{t(language, 'loadingShareSettings')}</p>
      )}
      {(error || notice || busy) && (
        <p className="share-feedback" role={error ? 'alert' : 'status'}>
          {error || (busy ? t(language, 'processing') : notice)}
        </p>
      )}
      {sharing && (!revokeDeadline || Date.parse(revokeDeadline) > Date.now()) && confirmation}
    </dialog>
  );
}
