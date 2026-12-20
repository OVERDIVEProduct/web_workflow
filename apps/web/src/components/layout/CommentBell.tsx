import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ROUTES } from "../../app/routes";
import "./commentBell.css";

const labels = { created: "新增了留言", reply: "回覆了留言", resolved: "已解決留言", reopened: "重新開啟留言" };
type Notice = {
  id: string; kind: keyof typeof labels; boardId: string; boardName: string;
  threadId: string; actor: string; avatar?: string; summary: string;
  created: number; resolved: number; isRead: number;
};
type Page = { items: Notice[]; unread: number; more?: boolean };
const base = (import.meta.env.VITE_API_BASE_URL || "/backend").replace(/\/$/, "");

export function CommentBell({ account }: { account: string }) {
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");
  const [board, setBoard] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const pending = useRef(false);
  const before = history.at(-1) ?? "";

  async function refresh(read?: string, target?: Notice) {
    if (pending.current) return;
    if (read) { pending.current = true; setBusy(true); }
    const ticket = ++request.current;
    try {
      const query = new URLSearchParams({ account, before, board });
      if (!open && !read) query.set("count", "1");
      if (read) query.set("read", read);
      const response = await fetch(base + "/api/comment-notifications?" + query, {
        method: read ? "POST" : "GET", credentials: "include", cache: "no-store", signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw Error(response.status === 401 ? "請重新登入" : "通知已失效或無法存取");
      const data: Page = await response.json();
      if (ticket !== request.current) return;
      setPage(data);
      setLoaded(open);
      setError("");
      if (target) {
        setOpen(false);
        navigate(ROUTES.workflow(target.boardId) + "?comment=" + encodeURIComponent(target.threadId));
      }
    } catch (e) {
      if (ticket !== request.current) return;
      setPage(undefined);
      setError(e instanceof Error && e.message.startsWith("請") ? e.message : "無法讀取通知，請確認權限或稍後重試");
    } finally {
      if (read) { pending.current = false; setBusy(false); }
    }
  }

  useEffect(() => {
    const update = () => { if (!document.hidden) void refresh(); };
    setLoaded(false);
    update();
    const timer = window.setInterval(update, 15000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      ++request.current;
      clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [account, before, board, open]);

  useEffect(() => {
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node) && !pending.current) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const unread = page?.unread ?? 0;
  return <div className="comment-bell" ref={root} onKeyDown={e => { if (!busy && e.key === "Escape") setOpen(false); }}>
    <button className="icon-control" aria-label={`留言通知，${unread} 則未讀`} aria-expanded={open}
      disabled={busy} onClick={() => { setHistory([]); setBoard(""); setOpen(!open); }}>
      <Bell size={18} />{unread > 0 && <b>{unread > 99 ? "99+" : unread}</b>}
    </button>
    {open && <section aria-label="留言通知" className="comment-inbox">
      <header>留言通知
        {board && <button disabled={busy} onClick={() => { setHistory([]); setBoard(""); }}>所有白板</button>}
        <button disabled={busy || !unread} onClick={() => refresh("all")}>全部標為已讀</button>
      </header>
      {error ? <p role="alert">{error}</p> : !page || !loaded ? <p>讀取中…</p> : !page.items.length && <p>目前沒有通知</p>}
      {loaded && page?.items.map(item => <article key={item.id} data-unread={!item.isRead}>
        <button className="notice-body" disabled={busy} onClick={() => refresh(item.id, item)}>
          {item.avatar && <img width="28" height="28" src={item.avatar} alt="" />}
          <span><strong>{!item.isRead && "● "}{item.actor} {labels[item.kind]}</strong>
            <span>{item.boardName} · {item.resolved ? "已解決" : "未解決"}</span>
            <span>{item.summary}</span>
          </span>
        </button>
        <footer><time>{new Date(Number(item.created)).toLocaleString("zh-TW")}</time>
          {!board && <button disabled={busy} onClick={() => { setHistory([]); setBoard(item.boardId); }}>只看此白板</button>}
          {!item.isRead && <button disabled={busy} onClick={() => refresh(item.id)}>標為已讀</button>}
        </footer>
      </article>)}
      <footer>
        {!!history.length && <button disabled={busy} onClick={() => setHistory(history.slice(0,-1))}>上一頁</button>}
        {loaded && page?.more && <button disabled={busy} onClick={() => setHistory([...history, page.items[page.items.length-1].id])}>下一頁</button>}
      </footer>
    </section>}
  </div>;
}
