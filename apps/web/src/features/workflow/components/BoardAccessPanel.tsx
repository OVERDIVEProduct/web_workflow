import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { ROUTES } from '../../../app/routes';
import { accountChanged, getRegisteredAccountId } from '../../profile/api/registrationApi';
import { askAccess, decideAccess, myRequest, type Permission } from '../api/boardSharing';
import { metadataChanged } from '../api/metadataEvents';
import { t } from '../../preferences/translations';
import { usePreferences } from '../../preferences/preferences';
import { sharingFailure, sharingSuccess } from '../sharingFeedback';
import { ResourcePageFailure } from '../../errors/ResourceRouteGuard';
import { pageLoginUrl } from '../../errors/loginReturn';

const messages = {
  network: 'boardCheckOffline',
  expired: 'boardCheckExpired',
  revoked: 'boardCheckDenied',
  deleted: 'boardCheckDeleted',
  server: 'boardCheckServer',
  unknown: 'boardCheckUnknown',
} as const;
export type AccessFailure = keyof typeof messages;
export function accessFailure(error: unknown, _previouslyOpen = false): AccessFailure {
  const status = (error as { status?: number })?.status;
  if (status === 401) return 'expired';
  if (status === 404) return 'deleted';
  if (status === 403) return 'revoked';
  if (!navigator.onLine || (error instanceof TypeError && !status)) return 'network';
  return 'server';
}

export function AccessDialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="board-dialog" aria-label={title} onCancel={close}>
      <h2>{title}</h2>
      {children}
      <button className="primary-button" onClick={close}>
        我知道了
      </button>
    </dialog>
  );
}

export function AccessApplication({ boardId, viewer = false }: { boardId: string; viewer?: boolean }) {
  const { language } = usePreferences();
  const [account] = useState(getRegisteredAccountId);
  const [lookup, setLookup] = useState<Awaited<ReturnType<typeof myRequest>> | 'loading' | 'failed' | 'expired'>('loading');
  const state = typeof lookup === 'object' ? lookup : undefined;
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const version = useRef(0);
  const refresh = useCallback(async () => {
    if (!account) return;
    const ticket = ++version.current;
    // Keep a loaded form mounted while background events refresh its state.
    setLookup(current => typeof current === 'string' ? 'loading' : current);
    try {
      const data = await myRequest(boardId, account);
      if (version.current === ticket) setLookup(data);
    } catch (failure) {
      if (version.current === ticket) setLookup(accessFailure(failure) === 'expired' ? 'expired' : 'failed');
    }
  }, [boardId, account]);
  useEffect(() => {
    void refresh();
    const update = () => void refresh();
    window.addEventListener(metadataChanged, update);
    return () => {
      ++version.current;
      window.removeEventListener(metadataChanged, update);
    };
  }, [refresh]);
  async function submit(permission?: Permission) {
    if (!account || busy) return;
    const action = permission ? 'request' : 'cancel';
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (permission) await askAccess(boardId, account, permission, reason);
      else if (state?.request) await decideAccess(boardId, account, state.request.id, 'cancel');
      setReason('');
      setNotice(sharingSuccess(action, language));
    } catch (e) {
      setError(sharingFailure(action, e, language));
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  if (!account || account !== getRegisteredAccountId()) return null;
  return (
    <section style={{ marginBlock: 16 }}>
      {lookup === 'loading' && <p role="status">正在查詢申請狀態…</p>}
      {lookup === 'expired' && <p role="alert">登入已過期，請<Link to={ROUTES.login}>重新登入</Link>。</p>}
      {lookup === 'failed' && (
        <div className="team-toolbar">
          <p role="alert">暫時無法取得申請狀態，請稍後重試。</p>
          <button className="team-secondary" disabled={busy} onClick={() => void refresh()}>
            重新查詢申請狀態
          </button>
        </div>
      )}
      {state?.projectAccessRequired && <p role="status">{t(language, 'boardRequestRestoreProject')}</p>}
      {state?.invitationId ? (
        <Link className="primary-button" to={ROUTES.workflows}>
          查看既有邀請
        </Link>
      ) : state?.request ? (
        <p>
          等待審核 · {state.request.permission}{' '}
          <button className="team-secondary" disabled={busy} onClick={() => void submit()}>
            取消申請
          </button>
        </p>
      ) : (
        state && !state.projectAccessRequired && (
          <>
            {!viewer && <p>你目前沒有此白板的存取權限。</p>}
            <label>
              申請理由（選填）
              <textarea
                className="field-control"
                maxLength={400}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <div className="team-toolbar">
              {!viewer && (
                <button className="team-secondary" disabled={busy} onClick={() => void submit('檢視者')}>
                  申請檢視權限
                </button>
              )}
              <button className="primary-button" disabled={busy} onClick={() => void submit('編輯者')}>
                申請編輯權限
              </button>
            </div>
          </>
        )
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

export function BoardAccessPanel({
  boardId,
  issue,
  retry,
}: {
  boardId: string;
  issue: AccessFailure;
  retry: () => void;
}) {
  const { language } = usePreferences();
  const location = useLocation();
  const [apply, setApply] = useState(false);
  useEffect(() => {
    if (issue === 'revoked' || issue === 'deleted') window.dispatchEvent(new Event(metadataChanged));
    const timer = issue === 'network' ? window.setTimeout(retry, 4000) : undefined;
    if (issue === 'network' || issue === 'server') window.addEventListener('online', retry);
    window.addEventListener(accountChanged, retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', retry);
      window.removeEventListener(accountChanged, retry);
    };
  }, [issue, retry]);
  if (issue === 'deleted') return <ResourcePageFailure status={404} />;
  return (
    <section className="panel" style={{ maxWidth: 550, margin: '8vh auto', padding: 24 }}>
      <h2 role="alert">{t(language, messages[issue])}</h2>
      {issue === 'expired' && <Link to={pageLoginUrl(location.pathname + location.search)}>{t(language, 'boardCheckLogin')}</Link>}
      {(issue === 'unknown' || apply) && <AccessApplication boardId={boardId} />}
      <div className="team-toolbar">
        <Link className="team-secondary" to={ROUTES.workflows}>
          {t(language, issue === 'unknown' ? 'boardCheckWorkspace' : 'boardCheckBack')}
        </Link>
        {issue === 'revoked' && !apply && (
          <button className="primary-button" onClick={() => setApply(true)}>
            {t(language, 'boardCheckApply')}
          </button>
        )}
        <button className="team-secondary" onClick={retry}>
          {t(language, 'boardCheckRetry')}
        </button>
      </div>
    </section>
  );
}
export function AccessWarning({ issue, retry, pending }: {
  issue: 'network' | 'server' | 'checking';
  retry: () => void;
  pending: boolean;
}) {
  const { language } = usePreferences();
  return (
    <div className="panel" role="status" style={{
      position: 'fixed', zIndex: 1000, top: 85, left: '50%', transform: 'translateX(-50%)',
      maxWidth: '92vw', padding: 16,
    }}>
      {t(language, issue === 'checking' ? 'boardCheckChecking' : issue === 'server' ? 'boardCheckUnavailable' : 'boardCheckOffline')}
      {pending && <p>{t(language, 'boardCheckPending')}</p>}
      {issue !== 'checking' && <button className="team-secondary" onClick={retry}>{t(language, 'boardCheckRetry')}</button>}
    </div>
  );
}
