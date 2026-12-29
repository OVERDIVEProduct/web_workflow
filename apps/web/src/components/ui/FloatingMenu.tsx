import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';
import './floatingMenu.css';

const MenuContext = createContext<{ active?: string; setActive: (id?: string) => void } | null>(null);

export function FloatingMenuProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<string>();
  return <MenuContext.Provider value={{ active, setActive }}>{children}</MenuContext.Provider>;
}

export type MenuItem = { label: string; icon: 'edit' | 'rename' | 'trash' | 'members' | 'share' | 'move'; onSelect: () => void };

export default function FloatingMenu({ label, items, className = '', disabled = false, panelClassName = '' }: {
  label: string; items: MenuItem[]; className?: string; disabled?: boolean; panelClassName?: string;
}) {
  const { language } = usePreferences();
  const id = useId();
  const context = useContext(MenuContext);
  // Editor dialogs can also be mounted outside the workspace layout.
  const [local, setLocal] = useState<string>();
  const { active, setActive } = context ?? { active: local, setActive: setLocal };
  const open = !disabled && active === id;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const keyboardOpen = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect || !panel.current) return;
      const { offsetWidth: width, offsetHeight: height } = panel.current;
      const top = rect.bottom + 4 + height <= window.innerHeight - 8 ? rect.bottom + 4 : rect.top - height - 4;
      setPosition({ left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)), top: Math.max(8, top) });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    if (keyboardOpen.current) panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, items.length]);

  useEffect(() => {
    if (disabled && active === id) setActive(undefined);
  }, [disabled, active, id, setActive]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) setActive(undefined);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setActive(undefined); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open, setActive]);

  return <>
    <button ref={trigger} type="button" disabled={disabled} className={`floating-menu-trigger ${className}`} aria-label={open ? t(language, 's26CloseMenu', { label }) : label}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={event => { keyboardOpen.current = event.detail === 0; setActive(open ? undefined : id); }}
      onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); keyboardOpen.current = true; setActive(id); } }}>
      <img src={`/images/navigation/${open ? 'cross' : 'board-more'}.svg`} width={24} height={24} alt="" />
    </button>
    {open && createPortal(<div ref={panel} id={id} role="menu" aria-label={label} className={`floating-menu ${panelClassName}`.trim()} style={position}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget) && !trigger.current?.contains(event.relatedTarget)) setActive(undefined); }}
      onKeyDown={event => {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }
      }}>
      {items.map(item => <button key={item.label} type="button" role="menuitem" onClick={() => { setActive(undefined); trigger.current?.focus(); item.onSelect(); }}>
        <img src={`/images/navigation/${item.icon === 'members' ? 'user' : `menu-${item.icon}`}.svg`} width={20} height={20} alt="" /><span>{item.label}</span>
      </button>)}
    </div>, trigger.current?.closest('dialog') ?? document.body)}
  </>;
}
