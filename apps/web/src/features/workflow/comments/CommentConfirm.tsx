import { useEffect, useRef, useState } from "react";

type Confirmation = { kind: "discard" | "delete"; action: () => void };

export function useCommentConfirm() {
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const drafts = useRef(new Set<string>()).current;
  function guard(action: () => void) {
    if (drafts.size) setConfirmation({ kind: "discard", action });
    else action();
  }
  return {
    drafts, guard, confirmation,
    confirmDelete: (action: () => void) => setConfirmation({ kind: "delete", action }),
    cancel: () => setConfirmation(undefined),
    accept: () => {
      setConfirmation(undefined);
      confirmation?.action();
    },
  };
}

export function CommentConfirm({ kind, onCancel, onAccept }: {
  kind: Confirmation["kind"]; onCancel: () => void; onAccept: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const deleting = kind === "delete";
  return <dialog ref={dialog} className="board-comment-confirm" aria-labelledby="board-comment-confirm-title"
    onCancel={event => { event.preventDefault(); onCancel(); }}
    onKeyDown={event => event.stopPropagation()}>
    <h2 id="board-comment-confirm-title">{deleting ? "確定要刪除留言？" : "捨棄尚未儲存的內容？"}</h2>
    <p>{deleting ? "刪除後將無法復原此留言。" : "目前的內容尚未送出或儲存，離開後將不會保留。"}</p>
    <div className="board-comment-actions">
      <button autoFocus type="button" onClick={onCancel}>{deleting ? "取消" : "繼續編輯"}</button>
      <button type="button" className={deleting ? "board-comment-danger" : "board-comment-primary"} onClick={onAccept}>
        {deleting ? "確認刪除" : "捨棄內容"}
      </button>
    </div>
  </dialog>;
}
