import { useEffect, useState, type FormEvent } from "react";
import { ViewportPortal } from "@xyflow/react";
import MarkdownText from "../components/MarkdownText";
import {
  deleteComment, editComment, readCommentThreads, replyToComment, resolveComment,
  type CommentAuthor, type CommentMessage, type CommentStore, type CommentThread,
} from "./commentStore";
import "./boardComments.css";

const participant = "/images/editor/participant.svg";
const filters = ["全部", "未解決", "已解決"] as const;
const pageSize = 5;
const dateFormat = new Intl.DateTimeFormat("zh-TW", { dateStyle: "short", timeStyle: "short" });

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

function Avatar({ author }: { author: CommentAuthor }) {
  const avatar = author.avatar?.startsWith("data:image/jpeg;base64,") ? author.avatar : participant;
  return <img className="board-comment-avatar" src={avatar} width={28} height={28} alt=""
    onError={event => { if (!event.currentTarget.src.endsWith(participant)) event.currentTarget.src = participant; }} />;
}

export function CommentMarkers({ threads, onOpen }: {
  threads: CommentThread[];
  onOpen: (thread: CommentThread) => void;
}) {
  return <ViewportPortal>
    {threads.filter(thread => !thread.resolved).map(thread => (
      <button key={thread.id} type="button" className="board-comment-marker nodrag nopan"
        style={{ left: thread.point.x, top: thread.point.y }}
        aria-label={`查看 ${thread.root.author.name} 的留言`}
        onPointerDown={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); onOpen(thread); }}>
        <Avatar author={thread.root.author} />
      </button>
    ))}
  </ViewportPortal>;
}

function CommentForm({ label, submitLabel, initial = "", onSubmit, onCancel }: {
  label: string;
  submitLabel: string;
  initial?: string;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState(initial);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    onSubmit(body);
    setBody("");
  }
  return <form className="board-comment-form" onSubmit={submit}>
    <textarea aria-label={label} placeholder={label} value={body}
      onChange={event => setBody(event.target.value)} rows={3} />
    <div className="board-comment-actions">
      {onCancel && <button type="button" onClick={onCancel}>取消</button>}
      <button className="board-comment-primary" type="submit" disabled={!body.trim()}>{submitLabel}</button>
    </div>
  </form>;
}

function Message({ message, author, onEdit, onDelete }: {
  message: CommentMessage;
  author: CommentAuthor;
  onEdit: (body: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  return <article className="board-comment-message">
    <header>
      <Avatar author={message.author} />
      <div><strong>{message.author.name}</strong>
        <small>{dateFormat.format(message.createdAt)}{message.editedAt && !message.deleted ? " · 已編輯" : ""}</small>
      </div>
    </header>
    {message.deleted ? <p>此留言已刪除</p> : editing ? (
      <CommentForm label="編輯留言" submitLabel="儲存" initial={message.body}
        onSubmit={body => { onEdit(body); setEditing(false); }} onCancel={() => setEditing(false)} />
    ) : <>
      <MarkdownText text={message.body} />
      {message.author.id === author.id && <div className="board-comment-actions">
        <button type="button" onClick={() => setEditing(true)}>編輯</button>
        <button type="button" onClick={() => {
          if (window.confirm("確定要刪除這則留言？")) onDelete();
        }}>刪除</button>
      </div>}
    </>}
  </article>;
}

export function CommentDiscussion({ thread, store, author, canResolve }: {
  thread: CommentThread;
  store: CommentStore;
  author: CommentAuthor;
  canResolve: boolean;
}) {
  return <>
    <div className="board-comment-actions">
      <span>{thread.resolved ? "已解決" : "未解決"}</span>
      {canResolve && <button type="button" onClick={() => resolveComment(store, thread.id, !thread.resolved)}>
        {thread.resolved ? "重新開啟" : "標記為已解決"}
      </button>}
    </div>
    {[thread.root, ...thread.replies].map(message => (
      <Message key={message.id} message={message} author={author}
        onEdit={body => editComment(store, thread.id, message.id, author.id, body)}
        onDelete={() => deleteComment(store, thread.id, message.id, author.id)} />
    ))}
    <CommentForm label="回覆留言（支援 Markdown）" submitLabel="回覆"
      onSubmit={body => replyToComment(store, thread.id, author, body)} />
  </>;
}

export function CommentOverview({ threads, canCreate, onStart, onLocate }: {
  threads: CommentThread[];
  canCreate: boolean;
  onStart: () => void;
  onLocate: (thread: CommentThread) => void;
}) {
  const [filter, setFilter] = useState<(typeof filters)[number]>("全部");
  const [page, setPage] = useState(0);
  const filtered = threads.filter(thread => filter === "全部" || thread.resolved === (filter === "已解決"));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages - 1);
  return <>
    <button type="button" className="board-comment-primary" disabled={!canCreate} onClick={onStart}>新增留言</button>
    <div className="board-comment-filters" role="group" aria-label="留言狀態">
      {filters.map(name => <button key={name} type="button" aria-pressed={name === filter}
        onClick={() => { setFilter(name); setPage(0); }}>{name}</button>)}
    </div>
    {!filtered.length && <p>{threads.length ? "此狀態沒有留言" : "這張白板尚無留言"}</p>}
    {filtered.slice(current * pageSize, (current + 1) * pageSize).map(thread => (
      <button key={thread.id} type="button" className="board-comment-list-item" onClick={() => onLocate(thread)}>
        <Avatar author={thread.root.author} />
        <span><strong>{thread.root.author.name}</strong>
          <span className="board-comment-summary">{thread.root.deleted ? "此留言已刪除" : thread.root.body}</span>
          <small>{dateFormat.format(thread.root.createdAt)} · {thread.resolved ? "已解決" : "未解決"}</small>
        </span>
      </button>
    ))}
    {pages > 1 && <nav className="board-comment-actions" aria-label="留言分頁">
      <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}>上一頁</button>
      <span>{current + 1} / {pages}</span>
      <button type="button" disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>下一頁</button>
    </nav>}
  </>;
}

export function NewComment({ onSubmit, onCancel }: { onSubmit: (body: string) => void; onCancel: () => void }) {
  return <CommentForm label="留言內容（支援 Markdown）" submitLabel="送出留言"
    onSubmit={onSubmit} onCancel={onCancel} />;
}
