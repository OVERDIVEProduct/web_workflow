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
import MemberActionMenu from '../../teams/MemberActionMenu';
import './sharing.css';

function Person({ person, detail }: { person: Member; detail: string }) {
  return (
    <span className="share-person">
      {person.avatar ? (
        <img src={person.avatar} alt="" />
      ) : (
        <b aria-hidden>{(person.name || person.email).slice(0, 1)}</b>
      )}
      <span>
        <strong>{person.name || person.email}</strong>
        <small>{person.email}</small>
        <small>{detail}</small>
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

export default function BoardSharingDialog(props: SharingProps) {
  return <SharingSettings key={props.boardId} {...props} />;
}

function SharingSettings({ boardId, boardName: initialName, reviewRequestId, onClose }: SharingProps) {
  const { language } = usePreferences();
  const tr = (zh: string, en: string) => (language === 'en' ? en : zh);
  const ref = useRef<HTMLDialogElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const reviewRow = useRef<HTMLDivElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const located = useRef(false);
  const { confirm, confirmation } = useConfirmAction();
  const [principal] = useState(() => getRegisteredAccountId() ?? '');
  const [sharing, setSharing] = useState<BoardSharing>();
  const [loadError, setLoadError] = useState('');
  const boardName = sharing?.boardName ?? (loadError ? undefined : initialName);
  const [duration, setDuration] = useState<BoardInviteDuration>('24h');
  const [permission, setPermission] = useState<Permission>('檢視者');
  const [address, setAddress] = useState('');
  const email = invitationEmail(address);
  const [showInvalid, setShowInvalid] = useState(false);
  const [check, setCheck] = useState<{ email: string; status: 'registered' | 'unregistered' | 'error' }>();
  const registration = check?.email === email ? check.status : undefined;
  const [manual, setManual] = useState(false);
  const [tab, setTab] = useState<'members' | 'invitations' | 'requests' | 'removed'>(reviewRequestId ? 'requests' : 'members');
  const [editingId, setEditingId] = useState<string>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const epoch = useRef(0);
  const boardUrl = new URL(ROUTES.workflow(boardId), window.location.origin).href;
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
  const canCheck = !!sharing && !!principal;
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
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
      if (action === 'invite') changeAddress('');
      setNotice(sharingSuccess(action, language));
    } catch (issue) {
      if (action === 'invite') {
        if (issue instanceof Error && issue.message === '此 Email 尚未註冊，請對方先完成註冊。')
          setCheck({ email, status: 'unregistered' });
        setError(boardInviteFailure(issue, language));
      } else setError(sharingFailure(action, issue, language));
    } finally {
      await reload();
      pending.current = false;
      setBusy(false);
    }
  }
  function verify(title: string, who: string, label: string, task: () => Promise<unknown>, action?: SharingAction) {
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
  function guestRow(g: BoardSharing['guests'][number]) {
    const waiting = g.status === '待接受';
    const label = t(language, waiting ? 'revokeInvitation' : 'removePermission');
    return (
      <div className="share-row" key={g.id}>
        <Person
          person={g}
          detail={
            tr('非團隊成員 · ', 'Non-team member · ') +
            (waiting
              ? g.expiresAt
                ? t(language, 'expiresAt') + ' ' + date(g.expiresAt)
                : t(language, 'neverExpires')
              : t(language, 'authorizationOngoing'))
          }
        />
        <select
          aria-label={t(language, 'boardPermissionForEmail', { email: g.email })}
          value={g.permission}
          onChange={(e) => {
            const value = e.target.value as Permission;
            void run(() => updateBoardGuest(boardId, g.id, value, principal, g.status), 'update');
          }}
        >
          {choices}
        </select>
        <button
          className="team-danger"
          onClick={() =>
            verify(
              label + '？',
              g.name +
                ' · ' +
                g.email +
                (waiting ? '' : tr(' 將失去此白板的直接授權。', ' will lose direct access.')),
              label,
              () => revokeBoardGuest(boardId, g.id, principal, g.status),
              waiting ? 'revoke' : 'remove',
            )
          }
        >
          {label}
        </button>
      </div>
    );
  }
  function roleLabel(value?: string | null) {
    if (value === 'owner') return t(language, 'roleOwner');
    if (value === 'editor' || value === 'guest-editor') return t(language, 'roleEditor');
    if (value === 'viewer' || value === 'guest-viewer') return t(language, 'roleViewer');
    return tr('未授權', 'No access');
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
  const waiting = sharing?.guests.filter((g) => g.status === '待接受') ?? [];
  const accepted = sharing?.guests.filter((g) => g.status === '已接受') ?? [];
  const removedIds = new Set(sharing?.memberPermissions.filter(rule => rule.permission === 'blocked').map(rule => rule.userId) ?? []);
  const activeMembers = sharing?.members.filter(member => !removedIds.has(member.userId)) ?? [];
  const removedMembers = sharing?.members.filter(member => removedIds.has(member.userId)) ?? [];
  const matching = (person: { name?: string; email: string }) => `${person.name ?? ''} ${person.email}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  return (
    <dialog
      ref={ref}
      className="board-dialog board-sharing-dialog"
      aria-labelledby="board-sharing-title"
      onCancel={onClose}
    >
      <div className="section-heading">
        <h2 id="board-sharing-title">
          {t(language, 'share')}{boardName && ' · ' + boardName}
        </h2>
        <button className="icon-control" aria-label={t(language, 'close')} onClick={onClose}>
          ×
        </button>
      </div>
      {sharing ? (
        <fieldset className="share-content" disabled={busy}>
          <p className="notice">{tr('變更會立即儲存。', 'Changes are saved automatically.')}</p>
          <form
            className="share-invite"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submitInvitation();
            }}
          >
            <label>
              {t(language, 'inviteMember')}
              <input
                ref={emailInput}
                className="field-control"
                type="email"
                required
                autoComplete="off"
                placeholder={tr('請輸入完整 Email', 'Enter the full email address')}
                aria-describedby="board-invite-status"
                aria-invalid={showInvalid}
                value={address}
                maxLength={254}
                onChange={(e) => changeAddress(e.target.value)}
                onBlur={() => { if (address.trim() && !email) setShowInvalid(true); }}
              />
            </label>
            <label>
              {t(language, 'boardPermission')}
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
                <option value="24h">{t(language, 'duration24hDefault')}</option>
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
                          mode + '？',
                          tr(
                            '未指定的一般成員將失去團隊授權及個別角色。',
                            'Unselected members will lose inherited access and overrides.',
                          ),
                          mode,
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
          {sharing.teamId && !restricted && <p className="notice">
            {t(language, sharing.projectId ? 's26BoardInheritanceNotice' : 's26BoardTeamNotice')}
          </p>}
          <div className="s26-member-tabs" role="tablist" aria-label={t(language, 'share')}>
            <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => setTab('members')}>{t(language, 'authorizedMembers')} · {activeMembers.length + accepted.length}</button>
            <button type="button" role="tab" aria-selected={tab === 'invitations'} onClick={() => setTab('invitations')}>{t(language, 'pendingInvitations')} · {waiting.length}</button>
            <button type="button" role="tab" aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>{t(language, 's26AccessRequests')} · {sharing.requests.length}</button>
            <button type="button" role="tab" aria-selected={tab === 'removed'} onClick={() => setTab('removed')}>{t(language, 's26RemovedMembers')} · {removedMembers.length}</button>
          </div>
          <input className="field-control s26-member-search" type="search" value={query}
            aria-label={t(language, 's26SearchMembers')} placeholder={t(language, 's26SearchMembers')}
            onChange={event => setQuery(event.target.value)} />
          {tab === 'members' && <div className="s26-share-list">
          {activeMembers.filter(matching).map((m) => {
            const locked = m.currentRole === 'owner' ? 'boardOwnerPermissionLocked'
              : m.userId === principal ? 'boardSelfPermissionLocked' : undefined;
            const checked = sharing.allowedMemberIds.includes(m.userId) || !!locked;
            const restriction = locked ?? (restricted && !checked ? 'boardMemberSelectionRequired' : undefined);
            const roleLabelText = t(language, 'boardPermissionForEmail', { email: m.email });
            const role = sharing.memberPermissions.find((p) => p.userId === m.userId)?.permission;
            const roleText = t(language, role === '編輯者' ? 'roleEditor' : role === '檢視者' ? 'roleViewer' : 's26InheritParentRole');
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
                            tr('取消指定成員資格？', 'Remove specified access?'),
                            m.name + ' · ' + m.email,
                            t(language, 'removePermission'),
                            () => saveRule(m.userId, false, 'blocked'),
                          )
                    }
                  />
                )}
                <Person
                  person={m}
                  detail={t(language, m.source === 'project' ? 's26BoardProjectSource' : 's26BoardTeamSource', { role: upperRoleLabel(m.role) }) + ' · ' + t(language, 's26BoardEffectiveRole', { role: roleLabel(m.currentRole) })}
                />
                {editingId === m.userId && !restriction ? (
                  <div className="s26-member-edit">
                    <select aria-label={roleLabelText} value={role ?? ''} onChange={(e) => {
                      const value = e.target.value as Permission | '';
                      void run(() => saveRule(m.userId, restricted ? checked : false, value || undefined));
                      setEditingId(undefined);
                    }}>
                      <option value="">{t(language, 's26InheritParentRole')}</option>{choices}
                    </select>
                    <button type="button" className="team-secondary" onClick={() => setEditingId(undefined)}>{t(language, 'cancel')}</button>
                  </div>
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
                {!locked && <MemberActionMenu label={t(language, 'teamMoreOptions', { name: m.name || m.email })} disabled={busy}
                  actions={[
                    ...(!restriction ? [{ label: t(language, 's26EditPermission'), onSelect: () => setEditingId(m.userId) }] : []),
                    { label: t(language, 'remove'), danger: true, onSelect: () => verify(
                      t(language, 'remove'), `${m.name} · ${m.email} — ${t(language, 's26BoardRemovalWarning')}`,
                      t(language, 'remove'), () => saveRule(m.userId, false, 'blocked'), 'remove') },
                  ]} />}
              </div>
            );
          })}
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
          {accepted.filter(matching).map(guestRow)}
          {!activeMembers.filter(matching).length && !accepted.filter(matching).length && (
            <p className="notice">{t(language, 'noAuthorizedMembers')}</p>
          )}
          </div>}
          {tab === 'removed' && <div className="s26-share-list">
            {removedMembers.filter(matching).length ? removedMembers.filter(matching).map(m => <div className="share-row" key={m.userId}>
              <Person person={m} detail={t(language, 's26RemovedFromBoard')} />
              <span className="s26-member-role">{t(language, 's26RemovedMembers')}</span>
              <MemberActionMenu label={t(language, 'teamMoreOptions', { name: m.name || m.email })} disabled={busy}
                actions={[{ label: t(language, 's26RestoreParentRole'), onSelect: () => void run(() => saveRule(m.userId, restricted, undefined), 'update') }]} />
            </div>) : <p className="notice">{t(language, 's26NoRemovedMembers')}</p>}
          </div>}
          {tab === 'invitations' && <div className="s26-share-list">
          {waiting.filter(matching).length ? (
            waiting.filter(matching).map(guestRow)
          ) : (
            <p className="notice">{t(language, 'noPendingInvitations')}</p>
          )}
          </div>}
          {tab === 'requests' && <div className="s26-share-list">
          <h3 ref={reviewHeading} tabIndex={-1}>
            {t(language, 's26AccessRequests')} · {sharing.requests.length}
          </h3>
          {reviewRequestId && !sharing.requests.some((r) => r.id === reviewRequestId) && !notice && !busy && (
            <p role="status">{tr('這筆申請已處理或已取消。', 'This request was already reviewed or cancelled.')}</p>
          )}
          {sharing.requests.filter(matching).map((r) => (
            <div
              className="share-row"
              key={r.id}
              ref={r.id === reviewRequestId ? reviewRow : undefined}
              tabIndex={r.id === reviewRequestId ? -1 : undefined}
            >
              <Person
                person={r}
                detail={`${roleLabel(r.currentRole)} → ${r.permission} · ${date(r.createdAt)} ${r.reason}`}
              />
              <button
                className="team-secondary"
                onClick={() => void run(() => decideAccess(boardId, principal, r.id, 'approve'), 'approve')}
              >
                {tr('核准', 'Approve')}
              </button>
              <button
                className="team-danger"
                onClick={() =>
                  verify(
                    tr('拒絕存取申請？', 'Reject access request?'),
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
            {tr('重新載入分享設定', 'Reload sharing settings')}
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
      {sharing && confirmation}
    </dialog>
  );
}
