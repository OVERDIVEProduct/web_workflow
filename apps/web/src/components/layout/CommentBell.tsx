import { metadataChanged } from '../../features/workflow/api/metadataEvents';
import { csrfAwareFetch as fetch } from '../../features/security/csrf';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { ROUTES } from '../../app/routes';
import BoardSharingDialog from '../../features/workflow/components/BoardSharingDialog';
import { usePreferences } from '../../features/preferences/preferences';
import { t, type TranslationKey } from '../../features/preferences/translations';
import './commentBell.css';

const tabs = {
  "all": "noticeAll",
  "unread": "noticeUnread",
  "invitations": "noticeInvitations",
  "permissions": "noticePermissions",
  "requests": "noticeRequests",
  "comments": "noticeComments"
} as const;
const labels = {
  "board.invited": "noticeBoardInvited",
  "team.invited": "noticeTeamInvited",
  "board.accepted": "noticeBoardAccepted",
  "team.accepted": "noticeTeamAccepted",
  "board.rejected": "noticeBoardRejected",
  "team.rejected": "noticeTeamRejected",
  "board.revoked": "noticeBoardRevoked",
  "team.revoked": "noticeTeamRevoked",
  "board.expired": "noticeBoardExpired",
  "team.expired": "noticeTeamExpired",
  "permission.editor": "noticePermissionEditor",
  "permission.viewer": "noticePermissionViewer",
  "permission.removed": "noticePermissionRemoved",
  "request.created": "noticeRequestCreated",
  "request.approved": "noticeRequestApproved",
  "request.rejected": "noticeRequestRejected",
  "created": "noticeCommentCreated",
  "reply": "noticeCommentReply",
  "resolved": "noticeCommentResolved",
  "reopened": "noticeCommentReopened"
} as const;
type Notice = {
  id: string;
  resourceId?: string;
  requestId?: string;
  kind: keyof typeof labels;
  boardId: string;
  boardName: string;
  threadId: string;
  actor: string;
  avatar?: string;
  summary: string;
  created: number;
  resolved: number;
  isRead: number;
};
type Page = { items: Notice[]; unread: number; more?: boolean };
const base = (import.meta.env.VITE_API_BASE_URL || '/backend').replace(/\/$/, '');

export function CommentBell({ account }: { account: string }) {
  const { language } = usePreferences();
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<{ boardId: string; requestId: string }>();
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState('');
  const [board, setBoard] = useState('');
  const [filter, setFilter] = useState('all');
  const [history, setHistory] = useState<Array<{ before: string; commentBefore: string }>>([]);
  const channel = useRef<BroadcastChannel | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const pending = useRef(false);
  const afterRead = useRef<(() => void) | null>(null);
  const { before, commentBefore } = history.at(-1) ?? { before: '', commentBefore: '' };

  async function refresh(read?: string, target?: Notice) {
    if (pending.current) return;
    if (read) {
      pending.current = true;
      setBusy(true);
    }
    const ticket = ++request.current;
    try {
      const query = new URLSearchParams({ account, before, commentBefore, filter, board });
      if (!open && !read) query.set('count', '1');
      if (read) query.set('read', read);
      const response = await fetch(base + '/api/notifications?' + query, {
        method: read ? 'POST' : 'GET',
        credentials: 'include',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw Error(response.status === 401 ? 'login' : 'unavailable');
      const data: Page = await response.json();
      if (ticket !== request.current) return;
      if (read) channel.current?.postMessage('read');
      setPage(data);
      setLoaded(open);
      setError('');
      if (target) {
        if (target.kind === 'request.created') {
          if (!target.resourceId || !target.requestId) {
            setError('review');
            return;
          }
          setOpen(false);
          setReview({ boardId: target.resourceId, requestId: target.requestId });
          return;
        }
        setOpen(false);
        if (target.kind.startsWith('team.')) navigate(ROUTES.teams);
        else if (target.resourceId)
          navigate(target.kind === 'board.invited' ? ROUTES.workflows : ROUTES.workflow(target.resourceId));
        else navigate(ROUTES.workflow(target.boardId) + '?comment=' + encodeURIComponent(target.threadId));
      }
    } catch (e) {
      if (ticket !== request.current) return;
      setPage(undefined);
      setError(e instanceof Error && e.message === 'login' ? 'login' : 'error');
    } finally {
      if (read) {
        pending.current = false;
        setBusy(false);
        afterRead.current?.();
      }
    }
  }

  useEffect(() => {
    // Focus, visibility and metadata events often arrive together. Keep at most
    // one follow-up if another change arrives while a GET or mark-read is pending.
    let active = true;
    let running = false;
    let dirty = false;
    let scheduled: number | undefined;
    function update() {
      if (!active || document.hidden) return;
      dirty = true;
      if (!running && !pending.current && scheduled === undefined) {
        scheduled = window.setTimeout(run, 80);
      }
    }
    async function run() {
      scheduled = undefined;
      if (!active || document.hidden) return;
      if (pending.current) {
        dirty = true;
        return;
      }
      dirty = false;
      running = true;
      try {
        await refresh();
      } finally {
        running = false;
        if (dirty) update();
      }
    }
    afterRead.current = () => { if (dirty) update(); };
    const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('notifications:' + account) : null;
    channel.current = bus;
    if (bus) bus.onmessage = update;
    window.addEventListener(metadataChanged, update);
    setLoaded(false);
    void run();
    const timer = window.setInterval(update, 15000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      active = false;
      afterRead.current = null;
      window.clearTimeout(scheduled);
      ++request.current;
      bus?.close();
      window.removeEventListener(metadataChanged, update);
      clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [account, before, commentBefore, filter, board, open]);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node) && !pending.current) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const unread = page?.unread ?? 0;
  return (
    <div
      className="comment-bell"
      ref={root}
      onKeyDown={(e) => {
        if (!busy && e.key === 'Escape') setOpen(false);
      }}
    >
      <button
        className="icon-control"
        aria-label={t(language, 'noticeUnreadLabel', { count: unread })}
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          setHistory([]);
          setBoard('');
          setFilter('all');
          setOpen(!open);
        }}
      >
        <Bell size={18} />
        {unread > 0 && <b>{unread > 99 ? '99+' : unread}</b>}
      </button>
      {review && createPortal(
        <BoardSharingDialog
          boardId={review.boardId}
          reviewRequestId={review.requestId}
          onClose={() => {
            setReview(undefined);
            requestAnimationFrame(() => root.current?.querySelector('button')?.focus());
          }}
        />,
        document.body,
      )}
      {open && (
        <section aria-label={t(language, 'noticeCenter')} className="comment-inbox">
          <header>
            {t(language, 'noticeCenter')}
            {board && (
              <button
                disabled={busy}
                onClick={() => {
                  setHistory([]);
                  setBoard('');
                }}
              >
                {t(language, 'noticeAllBoards')}
              </button>
            )}
            <button disabled={busy || !unread} onClick={() => refresh('all')}>
              {t(language, 'noticeMarkAll')}
            </button>
          </header>
          <div className="notice-tabs">
            {Object.entries(tabs).map(([key, text]) => (
              <button
                key={key}
                disabled={busy}
                aria-pressed={key === filter}
                onClick={() => {
                  setHistory([]);
                  setBoard('');
                  setFilter(key);
                }}
              >
                {t(language, text)}
              </button>
            ))}
          </div>
          {error ? (
            <p role="alert">{t(language, error === 'login' ? 'noticeLogin' : error === 'review' ? 'noticeReviewError' : 'noticeError')}</p>
          ) : !page || !loaded ? (
            <p>{t(language, 'noticeLoading')}</p>
          ) : (
            !page.items.length && <p>{t(language, 'noticeEmpty')}</p>
          )}
          {loaded &&
            page?.items.map((item) => (
              <article key={item.id} data-unread={!item.isRead}>
                <button className="notice-body" disabled={busy} onClick={() => refresh(item.id, item)}>
                  {item.avatar && <img width="28" height="28" src={item.avatar} alt="" />}
                  <span>
                    <strong>
                      {!item.isRead && '● '}
                      {t(language, (labels[item.kind] ?? 'noticeUnknown') as TranslationKey, { actor: item.actor ?? '' })}
                    </strong>
                    <span>
                      {item.boardName}
                      {item.threadId && ` · ${t(language, item.resolved ? 'commentResolved' : 'commentUnresolved')}`}
                    </span>
                    <span>{item.summary}</span>
                  </span>
                </button>
                <footer>
                  <time>{new Date(Number(item.created)).toLocaleString(language)}</time>
                  {item.boardId && !board && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        setHistory([]);
                        setBoard(item.boardId);
                      }}
                    >
                      {t(language, 'noticeThisBoard')}
                    </button>
                  )}
                  {!item.isRead && (
                    <button disabled={busy} onClick={() => refresh(item.id)}>
                      {t(language, 'noticeMarkRead')}
                    </button>
                  )}
                </footer>
              </article>
            ))}
          <footer>
            {!!history.length && (
              <button disabled={busy} onClick={() => setHistory(history.slice(0, -1))}>
                {t(language, 'previousPage')}
              </button>
            )}
            {loaded && page?.more && (
              <button
                disabled={busy}
                onClick={() =>
                  setHistory([
                    ...history,
                    {
                      before:
                        page.items
                          .filter((i) => i.id.startsWith('n'))
                          .at(-1)
                          ?.id.slice(1) ?? before,
                      commentBefore:
                        page.items
                          .filter((i) => i.id.startsWith('c'))
                          .at(-1)
                          ?.id.slice(1) ?? commentBefore,
                    },
                  ])
                }
              >
                {t(language, 'nextPage')}
              </button>
            )}
          </footer>
        </section>
      )}
    </div>
  );
}
