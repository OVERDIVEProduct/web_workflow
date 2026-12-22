import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './floatingMenu.css';

const MenuContext = createContext<{ active?: string; setActive: (id?: string) => void } | null>(null);

export function FloatingMenuProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<string>();
  return <MenuContext.Provider value={{ active, setActive }}>{children}</MenuContext.Provider>;
}

export type MenuItem = { label: string; icon: 'edit' | 'rename' | 'trash' | 'members' | 'share' | 'move'; onSelect: () => void };

export default function FloatingMenu({ label, items, className = '' }: { label: string; items: MenuItem[]; className?: string }) {
  const id = useId();
  const context = useContext(MenuContext);
  if (!context) throw new Error('FloatingMenu requires FloatingMenuProvider');
  const { active, setActive } = context;
  const open = active === id;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const keyboardOpen = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (rect) setPosition({ left: rect.right - 168, top: rect.bottom + 4 });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    if (keyboardOpen.current) panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) setActive(undefined);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setActive(undefined); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open, setActive]);

  return <>
    <button ref={trigger} type="button" className={`floating-menu-trigger ${className}`} aria-label={open ? `關閉${label}` : label}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={event => { keyboardOpen.current = event.detail === 0; setActive(open ? undefined : id); }}
      onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); keyboardOpen.current = true; setActive(id); } }}>
      <img src={`/images/navigation/${open ? 'cross' : 'board-more'}.svg`} width={24} height={24} alt="" />
    </button>
    {open && createPortal(<div ref={panel} id={id} role="menu" aria-label={label} className="floating-menu" style={position}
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
    </div>, document.body)}
  </>;
}
