import { useEffect, useRef, useState } from "react";
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';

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
  const { language } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const deleting = kind === "delete";
  return <dialog ref={dialog} className="board-comment-confirm" aria-labelledby="board-comment-confirm-title"
    onCancel={event => { event.preventDefault(); onCancel(); }}
    onKeyDown={event => event.stopPropagation()}>
    <h2 id="board-comment-confirm-title">{t(language, deleting ? 'confirmDeleteComment' : 'discardUnsavedComment')}</h2>
    <p>{t(language, deleting ? 'deleteCommentIrreversible' : 'commentDraftDiscardNotice')}</p>
    <div className="board-comment-actions">
      <button autoFocus type="button" onClick={onCancel}>{t(language, deleting ? 'cancel' : 'continueEditing')}</button>
      <button type="button" className={deleting ? "board-comment-danger" : "board-comment-primary"} onClick={onAccept}>
        {t(language, deleting ? 'confirmDelete' : 'discardContent')}
      </button>
    </div>
  </dialog>;
}
