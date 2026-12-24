import { useCallback, useEffect, useRef, useState } from 'react';
import {
  decideAccess,
  fetchBoardSharing,
  inviteBoardGuest,
  revokeBoardGuest,
  searchMembers,
  updateBoardGuest,
  updateBoardSharing,
  type BoardSharing,
  type BoardInviteDuration,
  type Member,
  type Permission,
} from '../api/boardSharing';
import { metadataChanged } from '../api/metadataEvents';
import { sharingFailure, sharingSuccess, type SharingAction } from '../sharingFeedback';
import { accountChanged, getRegisteredAccountId } from '../../profile/api/registrationApi';
import { ROUTES } from '../../../app/routes';
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';
import { useConfirmAction } from '../../../components/ui/ConfirmAction';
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

export default function BoardSharingDialog({
  boardId,
  boardName: initialName,
  reviewRequestId,
  onClose,
}: {
  boardId: string;
  boardName?: string;
  reviewRequestId?: string;
  onClose: () => void;
}) {
  const { language } = usePreferences();
  const tr = (zh: string, en: string) => (language === 'en' ? en : zh);
  const ref = useRef<HTMLDialogElement>(null);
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
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<Member[]>();
  const [selected, setSelected] = useState<Member>();
  const [manual, setManual] = useState(false);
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
      setLoadError(issue instanceof Error ? issue.message : '無法取得分享設定');
    }
  }, [boardId, principal, confirm]);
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
  useEffect(() => {
    if (!sharing || term.trim().length < 2 || selected) return;
    let live = true;
    const timer = setTimeout(
      () =>
        void searchMembers(boardId, term.trim(), principal)
          .then(({ users }) => {
            if (live) {
              setResults(users);
              if (users.length === 1) setSelected(users[0]);
            }
          })
          .catch((issue) => {
            if (live) setError(issue.message);
          }),
      350,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [boardId, term, principal, selected, !!sharing]);

  function resetSearch(value: string) {
    setTerm(value);
    setResults(undefined);
    setSelected(undefined);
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
      resetSearch('');
      setNotice(sharingSuccess(action, language));
    } catch (issue) {
      setError(sharingFailure(action, issue, language));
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
  const team = sharing?.members.find((m) => m.userId === selected?.userId);
  const guest = sharing?.guests.find((m) => m.userId === selected?.userId);
  const fixed = (m: BoardSharing['members'][number]) => m.currentRole === 'owner';
  const unregisteredEmail = results?.length === 0 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term.trim());
  function actionLabel() {
    if (unregisteredEmail) return tr('請對方先完成註冊', 'Ask them to register first');
    if (!selected) return t(language, 'inviteMember');
    if (team) return tr('設定權限', 'Set permissions');
    if (guest?.status === '待接受') return tr('更新邀請權限', 'Update invitation');
    if (guest) return tr('更新權限', 'Update permissions');
    return t(language, 'sendInvitation');
  }
  function saveRule(id: string, allow: boolean, role?: Permission, mode = sharing!.accessMode) {
    const data = sharing!;
    const ids = new Set(data.allowedMemberIds);
    if (allow) ids.add(id);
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
  useEffect(() => {
    if (!notice || busy) return;
    const timer = setTimeout(() => setNotice(''), 2500);
    return () => clearTimeout(timer);
  }, [notice, busy]);
  const waiting = sharing?.guests.filter((g) => g.status === '待接受') ?? [];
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
          <div className="share-search">
            <label>
              {tr('搜尋會員', 'Find member')}
              <input
                className="field-control"
                placeholder={tr('完整姓名或 Email', 'Full name or email')}
                value={term}
                maxLength={254}
                onChange={(e) => resetSearch(e.target.value)}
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
                disabled={!!team || !!guest}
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
            <button
              className="primary-button"
              disabled={!selected || selected.userId === principal || (!!team && fixed(team))}
              onClick={() =>
                selected &&
                void run(
                  () => team
                    ? saveRule(team.userId, true, permission)
                    : guest
                      ? updateBoardGuest(boardId, guest.id, permission, principal, guest.status)
                      : inviteBoardGuest(boardId, selected.email, permission, duration, principal, selected.userId),
                  team || guest ? 'update' : 'invite',
                )
              }
            >
              {actionLabel()}
            </button>
          </div>
          {results?.length === 0 && (
            <p role="status">
              {unregisteredEmail
                ? tr('此 Email 尚未註冊。', 'This email is not registered.')
                : tr('找不到符合的會員，請輸入完整姓名或 Email。', 'No matching member. Enter a full name or email.')}
            </p>
          )}
          {results?.map((m) => (
            <button
              key={m.userId}
              className="share-match"
              aria-pressed={selected === m}
              onClick={() => setSelected(m)}
            >
              <Person
                person={m}
                detail={
                  m.userId === principal
                    ? tr('不能邀請自己', 'You cannot invite yourself')
                    : sharing.members.some((v) => v.userId === m.userId)
                      ? tr('團隊成員 · 直接設定', 'Team member')
                      : (sharing.guests.find((g) => g.userId === m.userId)?.status ??
                        tr('非團隊成員 · 站內邀請', 'Non-team member · invitation'))
                }
              />
            </button>
          ))}
          <p className="notice">{t(language, 'boardInviteDurationNotice')}</p>
          {sharing.teamId && (
            <div className="share-mode">
              <strong>{t(language, 'accessMode')}</strong>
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
          <h3>{t(language, 'authorizedMembers')}</h3>
          {sharing.members.map((m) => {
            const locked = fixed(m) || m.userId === principal;
            const checked = sharing.allowedMemberIds.includes(m.userId) || locked;
            const role = sharing.memberPermissions.find((p) => p.userId === m.userId)?.permission;
            return (
              <div className="share-row" key={m.userId}>
                {restricted && (
                  <input
                    aria-label={m.email}
                    type="checkbox"
                    disabled={locked}
                    checked={checked}
                    onChange={(e) =>
                      e.target.checked
                        ? void run(() => saveRule(m.userId, true))
                        : verify(
                            tr('取消指定成員資格？', 'Remove specified access?'),
                            m.name + ' · ' + m.email,
                            t(language, 'removePermission'),
                            () => saveRule(m.userId, false),
                          )
                    }
                  />
                )}
                <Person
                  person={m}
                  detail={tr('團隊', 'Team ') + m.role + ' · ' + tr('白板', 'Board ') + roleLabel(m.currentRole)}
                />
                <select
                  aria-label={t(language, 'boardPermissionForEmail', { email: m.email })}
                  disabled={locked || (restricted && !checked)}
                  value={restricted && !checked ? '' : (role ?? '')}
                  onChange={(e) => {
                    const value = e.target.value as Permission;
                    void run(() => saveRule(m.userId, checked, value));
                  }}
                >
                  <option value="">{t(language, 'inheritTeamRole')}</option>
                  {choices}
                </select>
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
          {sharing.guests.filter((g) => g.status === '已接受').map(guestRow)}
          {!sharing.members.length && !sharing.guests.some((g) => g.status === '已接受') && (
            <p className="notice">{t(language, 'noAuthorizedMembers')}</p>
          )}
          <h3>
            {t(language, 'pendingInvitations')} · {waiting.length}
          </h3>
          {waiting.length ? (
            waiting.map(guestRow)
          ) : (
            <p className="notice">{t(language, 'noPendingInvitations')}</p>
          )}
          <h3 ref={reviewHeading} tabIndex={-1}>
            {tr('待審核存取申請', 'Access requests')} · {sharing.requests.length}
          </h3>
          {reviewRequestId && !sharing.requests.some((r) => r.id === reviewRequestId) && !notice && !busy && (
            <p role="status">{tr('這筆申請已處理或已取消。', 'This request was already reviewed or cancelled.')}</p>
          )}
          {sharing.requests.map((r) => (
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
