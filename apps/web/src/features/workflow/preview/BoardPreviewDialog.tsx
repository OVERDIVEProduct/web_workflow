import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import BoardPreview from "./BoardPreview";

export default function BoardPreviewDialog(props: ComponentProps<typeof BoardPreview>) {
  const { language } = usePreferences();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return createPortal(
    <dialog
      ref={dialogRef}
      className="board-preview-modal"
      aria-label={t(language, "presentationPreview")}
      onCancel={event => event.preventDefault()}
      onKeyDown={event => {
        // Keep editor and React Flow document shortcuts outside the modal.
        event.stopPropagation();
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") event.preventDefault();
      }}
    >
      <BoardPreview {...props} />
    </dialog>,
    document.body,
  );
}
