import { useEffect, useRef, useState } from 'react';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';

type Action = { title: string; detail: string; label: string; execute: () => void };
export function useConfirmAction() {
  const [action, confirm] = useState<Action>();
  return { confirm, confirmation: action && <ConfirmAction action={action} close={() => confirm(undefined)} /> };
}
function ConfirmAction({ action, close }: { action: Action; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { language } = usePreferences();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="board-dialog" aria-label={action.title} onCancel={close}>
      <h2>{action.title}</h2>
      <p style={{ overflowWrap: 'anywhere' }}>{action.detail}</p>
      <div className="team-toolbar">
        <button type="button" className="team-secondary" onClick={close}>
          {t(language, 'cancel')}
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => {
            close();
            action.execute();
          }}
        >
          {action.label}
        </button>
      </div>
    </dialog>
  );
}
