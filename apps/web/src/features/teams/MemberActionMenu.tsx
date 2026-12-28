import { useEffect, useRef, useState } from 'react';

type Action = { label: string; onSelect: () => void; danger?: boolean };

export default function MemberActionMenu({ label, actions, disabled = false }: {
  label: string;
  actions: Action[];
  disabled?: boolean;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = details.current;
    if (!open || !element) return;
    const closeOutside = (event: Event) => {
      if (!element.contains(event.target as Node)) element.open = false;
    };
    element.querySelector('.s26-member-menu-items')?.scrollIntoView({ block: 'nearest' });
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [open]);
  return <details ref={details} className="s26-member-menu"
    onToggle={event => setOpen(event.currentTarget.open)}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}>
    <summary aria-label={label} aria-disabled={disabled} tabIndex={disabled ? -1 : undefined}
      onClick={event => { if (disabled) event.preventDefault(); }}>
      <span aria-hidden="true">⋯</span>
    </summary>
    <div className="s26-member-menu-items">
      {actions.map(action => <button key={action.label} type="button" className={action.danger ? 'is-danger' : undefined}
        disabled={disabled} onClick={() => { details.current?.removeAttribute('open'); action.onSelect(); }}>
        {action.label}
      </button>)}
    </div>
  </details>;
}
