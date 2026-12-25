import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ViewportPortal, useViewport } from "@xyflow/react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, MessageCircle, MoreHorizontal, X } from "lucide-react";
import MarkdownText from "../components/MarkdownText";
import { CommentComposer } from "./CommentComposer";
import {
  deleteComment, editComment, readCommentThreads, replyToComment,
  type CommentAuthor, type CommentMessage, type CommentPoint, type CommentStore, type CommentThread,
} from "./commentStore";
import "./boardComments.css";
import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import UserAvatar from '../../../components/ui/UserAvatar';
import { isDefaultAvatar } from '../../profile/defaultAvatar';
import { boardAvatarSource } from "../api/workflowApi";
import type { Collaborator } from "../collaboration/useCollaborativeWorkflow";

const filters = ["commentAll", "commentUnresolved", "commentResolved"] as const;
const pageSize = 5;
const panelWidth = 360;
const panelGap = 14;

function panelArea(board: HTMLElement, dock: Element | null) {
  const bounds = board.getBoundingClientRect();
  const toolbar = dock?.getBoundingClientRect();
  const side = dock?.getAttribute("data-position") === "side";
  const left = Math.max(0, -bounds.left) + 12;
  const top = Math.max(0, -bounds.top) + 12;
  const right = Math.min(bounds.right, window.innerWidth, side && toolbar ? toolbar.left : Infinity) - bounds.left - 12;
  const bottom = Math.min(bounds.bottom, window.innerHeight, !side && toolbar ? toolbar.top : Infinity) - bounds.top - 12;
  const width = Math.min(panelWidth, Math.max(0, right - left));
  return { bounds, left, top, right, bottom, width, stack: right - left < width * 2 + panelGap };
}

function formatDate(timestamp: number, language: "zh-TW" | "en") {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const time = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", ...(language === "zh-TW" ? { hourCycle: "h23" as const } : {}) }).format(date);
  if (date.toDateString() === today.toDateString()) return t(language, "commentToday", { time });
  if (date.toDateString() === yesterday.toDateString()) return t(language, "commentYesterday", { time });
  return new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "short" }).format(date);
}

function summary(message: CommentMessage, language: "zh-TW" | "en") {
  if (message.deleted) return t(language, "commentDeleted");
  return message.body
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-+*]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/gm, "")
    .replace(/(\*{1,3}|_{1,3}|~{2}|`+)([^\n]+?)\1/g, "$2")
    .replace(/^\s*`{3,}.*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function useBoardComments(store?: CommentStore) {
  const [threads, setThreads] = useState<CommentThread[]>([]);
  useEffect(() => {
    const read = () => setThreads(store ? readCommentThreads(store) : []);
    store?.observeDeep(read);
    read();
    return () => store?.unobserveDeep(read);
  }, [store]);
  return threads;
}

export const CurrentCommentAvatar = createContext<{
  authorId: string;
  avatar?: string | null;
  boardId?: string;
  collaborators?: readonly Collaborator[];
} | undefined>(undefined);

export function Avatar({ author }: { author: CommentAuthor }) {
  const current = useContext(CurrentCommentAvatar);
  const member = author.id.startsWith('account:');
  const self = current?.authorId === author.id;
  const avatar = self && (current.boardId || current.avatar !== undefined) ? current.avatar : author.avatar;
  const thumbnail = avatar?.startsWith("data:image/jpeg;base64,") ? avatar : undefined;
  let src = thumbnail;
  let boardViewer: string | undefined;
  if (member && current?.boardId && !self) {
    const accountId = author.id.slice('account:'.length);
    const online = current.collaborators?.find(peer => peer.accountId === accountId);
    // A stored comment thumbnail is not proof of the author's current avatar or board access.
    src = online ? online.avatarUrl : boardAvatarSource(current.boardId, accountId);
    boardViewer = current.authorId;
  }
  return <UserAvatar kind={member ? 'member' : 'guest'} identity={author.id}
    className="board-comment-avatar" src={src} fallbackSrc={isDefaultAvatar(avatar) ? avatar : undefined}
    boardViewer={boardViewer} width={32} height={32} alt="" />;
}

export function CommentBubble({ author }: { author: CommentAuthor }) {
  return <>
    <svg className="board-comment-bubble" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 1.5C8 1.5 1.5 7.7 1.5 15.4c0 4.1 1.7 7.6 4.5 10.2L4 31.25l8.5-2.25c1.1.2 2.3.3 3.5.3 8 0 14.5-6.2 14.5-13.9S24 1.5 16 1.5Z" />
    </svg>
    <Avatar author={author} />
  </>;
}

export function CommentMarkers({ threads, selectedId, draft, onOpen }: {
  threads: CommentThread[];
  selectedId?: string;
  draft?: { point: CommentPoint; author: CommentAuthor };
  onOpen: (thread: CommentThread) => void;
}) {
  const { language } = usePreferences();
  const { zoom } = useViewport();
  const position = (point: CommentPoint) => ({ left: point.x, top: point.y, transform: `scale(${1 / zoom})` });
  return <ViewportPortal>
    {threads.filter(thread => !thread.resolved || thread.id === selectedId).map(thread => (
      <div key={thread.id} className="board-comment-anchor" data-selected={thread.id === selectedId}
        style={position(thread.point)}>
        <button type="button" className="board-comment-marker nodrag nopan"
          aria-label={t(language, "commentViewBy", { name: thread.root.author.name })} aria-pressed={thread.id === selectedId}
          title={`${thread.root.author.name}：${summary(thread.root, language).slice(0, 120)}`}
          onPointerDown={event => event.stopPropagation()}
          onDoubleClick={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); onOpen(thread); }}>
          <CommentBubble author={thread.root.author} />
        </button>
      </div>
    ))}
    {draft && <div className="board-comment-anchor" data-selected="true" style={position(draft.point)}>
      <span className="board-comment-marker board-comment-draft-marker" aria-hidden="true"><CommentBubble author={draft.author} /></span>
    </div>}
  </ViewportPortal>;
}

export function CommentIconButton({ label, children, onClick, expanded }: {
  label: string; children: ReactNode; onClick: () => void; expanded?: boolean;
}) {
  return <button type="button" className="board-comment-icon-button" title={label} aria-label={label}
    aria-expanded={expanded} onClick={onClick}>{children}</button>;
}

export function CommentStatus({ resolved }: { resolved: boolean }) {
  const { language } = usePreferences();
  return <span className="board-comment-status" data-resolved={resolved}>{t(language, resolved ? "commentResolved" : "commentUnresolved")}</span>;
}

function ReplyCount({ count }: { count: number }) {
  const { language } = usePreferences();
  return <span className="board-comment-reply-count">
    <MessageCircle size={14} aria-hidden="true" />{t(language, count === 1 ? "commentRepliesOne" : "commentReplies", { count })}
  </span>;
}

export function CommentOverview({ threads, selectedId, anchor, canvas, panel, hasFloating, collapsed, onCollapse, onClose, onLocate }: {
  threads: CommentThread[];
  selectedId?: string;
  anchor: RefObject<HTMLButtonElement | null>;
  canvas: RefObject<HTMLDivElement | null>;
  panel: RefObject<HTMLElement | null>;
  hasFloating: boolean;
  collapsed: boolean;
  onCollapse: () => void;
  onClose: () => void;
  onLocate: (thread: CommentThread) => void;
}) {
  const { language } = usePreferences();
  const [filter, setFilter] = useState<(typeof filters)[number]>("commentAll");
  const [page, setPage] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const filtered = threads.filter(thread => filter === "commentAll" || thread.resolved === (filter === "commentResolved"));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages - 1);

  useLayoutEffect(() => {
    const button = anchor.current;
    const board = canvas.current;
    const element = panel.current;
    if (!board || !element || !button) return;
    const dock = board.querySelector(".editor-dock");
    function layout() {
      if (!board || !element || !button) return;
      const area = panelArea(board, dock);
      const { bounds, width, right, bottom } = area;
      const target = button.getBoundingClientRect();
      const top = Math.max(area.top, target.bottom + panelGap - bounds.top);
      const edge = hasFloating ? right : Math.min(right, target.right - bounds.left);
      const left = Math.max(area.left, edge - width);
      const available = bottom - top;
      const maxHeight = hasFloating && area.stack ? Math.max(160, available * .45) : available;
      Object.assign(element.style, { width: `${width}px`, left: `${left}px`, top: `${top}px`,
        maxHeight: `${Math.max(0, Math.min(available, maxHeight))}px` });
    }
    layout();
    let frame = 0;
    const scheduleLayout = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };
    const observer = new ResizeObserver(scheduleLayout);
    observer.observe(board);
    if (dock) observer.observe(dock);
    observer.observe(button);
    if (button.parentElement) observer.observe(button.parentElement);
    window.addEventListener("resize", scheduleLayout);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", scheduleLayout);
    };
  }, [anchor, canvas, panel, hasFloating]);

  useLayoutEffect(() => {
    if (!collapsed && list.current) list.current.scrollTop = savedScroll.current;
  }, [collapsed]);

  function updatePage(next: number) {
    savedScroll.current = 0;
    setPage(next);
    if (list.current) list.current.scrollTop = 0;
  }

  return <aside ref={panel} className="board-comment-panel board-comment-overview" aria-label={t(language, "boardComments")}
    onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <header className="board-comment-heading">
      <h2>{t(language, "boardComments")}</h2>
      <div className="board-comment-actions">
        <CommentIconButton label={t(language, collapsed ? "commentExpand" : "commentCollapse")} expanded={!collapsed} onClick={onCollapse}>
          {collapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
        </CommentIconButton>
        <CommentIconButton label={t(language, "commentCloseOverview")} onClick={onClose}><X size={18} /></CommentIconButton>
      </div>
    </header>
    <div className="board-comment-overview-body" hidden={collapsed}>
      <div className="board-comment-filters" role="group" aria-label={t(language, "commentStatus")}>
        {filters.map(name => <button key={name} type="button" aria-pressed={name === filter}
          onClick={() => { setFilter(name); updatePage(0); }}>{t(language, name)}</button>)}
      </div>
      <div className="board-comment-list" ref={list} onScroll={event => {
        if (!collapsed) savedScroll.current = event.currentTarget.scrollTop;
      }}>
        {!filtered.length && <p className="board-comment-empty">{t(language, threads.length ? "commentEmptyFilter" : "commentEmptyBoard")}</p>}
        {filtered.slice(current * pageSize, (current + 1) * pageSize).map(thread => (
          <button key={thread.id} type="button" className="board-comment-list-item"
            aria-pressed={thread.id === selectedId} onClick={() => onLocate(thread)}>
            <Avatar author={thread.root.author} />
            <span className="board-comment-list-text"><strong>{thread.root.author.name}</strong>
              <span className="board-comment-summary">{summary(thread.root, language)}</span>
              <span className="board-comment-meta"><time dateTime={new Date(thread.root.createdAt).toISOString()}>
                {formatDate(thread.root.createdAt, language)}
              </time><ReplyCount count={thread.replies.length} /><CommentStatus resolved={thread.resolved} /></span>
            </span>
          </button>
        ))}
      </div>
      {pages > 1 && <nav className="board-comment-pagination" aria-label={t(language, "commentPagination")}>
        <button type="button" aria-label={t(language, "previousPage")} title={t(language, "previousPage")} disabled={current === 0} onClick={() => updatePage(current - 1)}>
          <ChevronLeft size={16} />
        </button>
        <span aria-current="page">{current + 1}</span><small>／ {pages}</small>
        <button type="button" aria-label={t(language, "nextPage")} title={t(language, "nextPage")} disabled={current + 1 === pages} onClick={() => updatePage(current + 1)}>
          <ChevronRight size={16} />
        </button>
      </nav>}
    </div>
  </aside>;
}

function Message({ message, author, onEdit, onDelete, guard }: {
  message: CommentMessage;
  author: CommentAuthor;
  onEdit: (body: string) => void;
  onDelete: () => void;
  guard: (action: () => void) => void;
}) {
  const { language } = usePreferences();
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuId = useId();
  return <article className="board-comment-message">
    <header>
      <Avatar author={message.author} />
      <div><strong>{message.author.name}</strong>
        <small>{formatDate(message.createdAt, language)}{message.editedAt && !message.deleted ? ` · ${t(language, "commentEdited")}` : ""}</small>
      </div>
      {!message.deleted && !editing && message.author.id === author.id && <div className="board-comment-menu">
        <button type="button" className="board-comment-icon-button" title={t(language, "commentActions")} aria-label={t(language, "commentActions")}
          aria-expanded={menu} aria-controls={menuId} onBlur={event => {
            if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setMenu(false);
          }} onClick={() => setMenu(value => !value)}><MoreHorizontal size={18} /></button>
        {menu && <div id={menuId} className="board-comment-menu-options" onBlur={event => {
          if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setMenu(false);
        }}>
          <button type="button" onClick={() => { setMenu(false); setEditing(true); }}>{t(language, "commentEdit")}</button>
          <button type="button" className="board-comment-delete-option"
            onClick={() => { setMenu(false); onDelete(); }}>{t(language, "commentDelete")}</button>
        </div>}
      </div>}
    </header>
    {message.deleted ? <p>{t(language, "commentDeleted")}</p> : editing ? (
      <CommentComposer label={t(language, "commentEdit")} submitLabel={t(language, "save")} initial={message.body}
        onSubmit={body => { onEdit(body); setEditing(false); }} onCancel={() => guard(() => setEditing(false))} />
    ) : <MarkdownText text={message.body} />}
  </article>;
}

export function CommentDiscussion({ thread, unavailable, store, author, guard, confirmDelete }: {
  thread: CommentThread;
  unavailable: boolean;
  store: CommentStore;
  author: CommentAuthor;
  guard: (action: () => void) => void;
  confirmDelete: (action: () => void) => void;
}) {
  const { language } = usePreferences();
  const list = useRef<HTMLDivElement>(null);
  return <>
    {!unavailable && <div className="board-comment-meta"><CommentStatus resolved={thread.resolved} /><ReplyCount count={thread.replies.length} /></div>}
    <div className="board-comment-messages" ref={list}>
      {[thread.root, ...thread.replies].map(message => (
        <Message key={message.id} message={message} author={author} guard={guard}
          onEdit={body => editComment(store, thread.id, message.id, author.id, body)}
          onDelete={() => confirmDelete(() => deleteComment(store, thread.id, message.id, author.id))} />
      ))}
    </div>
    {thread.resolved && !unavailable && <p className="board-comment-resolved-note">{t(language, "commentResolvedNote")}</p>}
    <div className="board-comment-reply" hidden={thread.resolved}>
      <Avatar author={author} />
      <CommentComposer label={t(language, "commentReplyPlaceholder")} submitLabel={t(language, "commentSubmitReply")} compact iconSubmit disabled={thread.resolved || unavailable}
        onSubmit={body => {
          if (!replyToComment(store, thread.id, author, body)) return false;
          requestAnimationFrame(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; });
          return true;
        }} />
    </div>
  </>;
}

export function CommentFloatingPanel({ point, canvas, overview, isOverviewVisible, title, actions, children }: {
  point: CommentPoint;
  canvas: RefObject<HTMLDivElement | null>;
  overview: RefObject<HTMLElement | null>;
  isOverviewVisible: boolean;
  title: string;
  actions: ReactNode;
  children: ReactNode;
}) {
  const viewport = useViewport();
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const board = canvas.current;
    const element = panel.current;
    if (!board || !element) return;
    const dock = board.querySelector(".editor-dock");
    const overviewPanel = overview.current ?? board.querySelector(".board-comment-overview");

    function layout() {
      if (!board || !element) return;
      const area = panelArea(board, dock);
      const { bounds, width, bottom } = area;
      const rect = overviewPanel?.getBoundingClientRect();
      const minTop = rect && area.stack ? rect.bottom - bounds.top + panelGap : area.top;
      const maxHeight = Math.max(0, bottom - minTop);
      element.style.width = `${width}px`;
      element.style.maxHeight = `${maxHeight}px`;
      const height = element.offsetHeight;
      const x = point.x * viewport.zoom + viewport.x;
      const y = point.y * viewport.zoom + viewport.y;
      const maxLeft = area.right - width;
      const clampLeft = (left: number) => Math.max(area.left, Math.min(maxLeft, left));
      const clampTop = (top: number) => Math.max(minTop, Math.min(bottom - height, top));
      const preferredTop = clampTop(y - 30);
      const right = x + 38;
      const left = x - width - panelGap;
      const preferred = right <= maxLeft ? right : left;
      const candidates = [preferred, preferred === right ? left : right].map(position =>
        ({ left: clampLeft(position), top: preferredTop }));
      if (rect && !area.stack) {
        const ox = rect.left - bounds.left;
        const oy = rect.top - bounds.top;
        const overlap = (candidate: { left: number; top: number }) =>
          Math.max(0, Math.min(candidate.left + width, ox + rect.width) - Math.max(candidate.left, ox)) *
          Math.max(0, Math.min(candidate.top + height, oy + rect.height) - Math.max(candidate.top, oy));
        candidates.push({ left: clampLeft(preferred), top: clampTop(oy + rect.height + panelGap) });
        candidates.push({ left: clampLeft(ox - width - panelGap), top: preferredTop });
        candidates.sort((a, b) => overlap(a) - overlap(b));
      }
      element.style.left = `${candidates[0].left}px`;
      element.style.top = `${candidates[0].top}px`;
    }
    layout();
    let frame = 0;
    const scheduleLayout = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };
    const observer = new ResizeObserver(scheduleLayout);
    observer.observe(board);
    observer.observe(element);
    if (dock) observer.observe(dock);
    if (overviewPanel) observer.observe(overviewPanel);
    window.addEventListener("resize", scheduleLayout);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", scheduleLayout);
    };
  }, [canvas, overview, isOverviewVisible, point, viewport.x, viewport.y, viewport.zoom]);

  return canvas.current && createPortal(
    <aside ref={panel} className="board-comment-panel board-comment-floating" aria-label={title}
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}>
      <header className="board-comment-heading"><h2>{title}</h2>
        <div className="board-comment-actions">{actions}</div>
      </header>
      {children}
    </aside>, canvas.current);
}
