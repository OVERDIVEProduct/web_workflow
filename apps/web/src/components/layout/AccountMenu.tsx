import { UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ROUTES } from '../../app/routes';
import { logoutBoardAccount, getBoardSession } from '../../features/workflow/api/anonymousSession';
import { useCurrentAvatar } from '../../features/profile/useCurrentAvatar';
import UserAvatar from '../ui/UserAvatar';
import './boardTopbar.css';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';

type Props = {
  account?: { displayName: string } | null;
  unavailable?: boolean;
  onRetry?: () => void;
  onSignedOut?: () => void;
};

export default function AccountMenu({ account, unavailable = false, onRetry, onSignedOut }: Props) {
  const { language } = usePreferences();
  const avatar = useCurrentAvatar();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [member, setMember] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open || unavailable || account) return;
    let active = true;
    void getBoardSession().then(value => { if (active) setMember(value.kind === 'member'); }).catch(() => { if (active) setMember(false); });
    return () => { active = false; };
  }, [open, unavailable, account]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const signOut = async () => {
    setLogoutError('');
    try {
      await logoutBoardAccount();
      setOpen(false);
      if (onSignedOut) onSignedOut();
      else window.location.assign(ROUTES.login);
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : t(language, 'logoutFailed'));
    }
  };

  return <div className="topbar-account-menu" ref={menuRef}>
    <button type="button" className="topbar-account icon-control" aria-label={t(language, 'accountMenuOpen')} aria-expanded={open} aria-haspopup="menu" title={t(language, 'accountMenu')} onClick={() => setOpen(value => !value)}>
      {unavailable ? <UserRound size={20} aria-hidden="true" /> : <UserAvatar {...avatar} width={34} height={34} alt="" />}
    </button>
    {open && <div className="topbar-account-card-list" role="menu" aria-label={t(language, 'accountMenu')}>
      {unavailable ? <>
        <p role="alert">{t(language, 'loginStatusUnavailable')}</p>
        <button type="button" className="topbar-account-card" role="menuitem" onClick={() => { setOpen(false); onRetry?.(); }}>{t(language, 'retry')}</button>
      </> : <>
        <Link to={account ? ROUTES.profile : ROUTES.login} className="topbar-account-card" role="menuitem" onClick={() => setOpen(false)}>
          <UserAvatar {...avatar} width={20} height={20} alt="" />
          <span>{account ? t(language, 'accountInfoFor', { name: account.displayName }) : t(language, 'loginAccount')}</span>
        </Link>
        <Link to={ROUTES.orders} className="topbar-account-card" role="menuitem" onClick={() => setOpen(false)}><span>{t(language, 'pageOrders')}</span></Link>
        <Link to={ROUTES.login} className="topbar-account-card topbar-account-switch" role="menuitem" onClick={() => setOpen(false)}><span>{t(language, 'switchAccount')}</span></Link>
        {(member || account) && <button type="button" className="topbar-account-card" role="menuitem" onClick={() => void signOut()}>{t(language, 'logout')}</button>}
        {logoutError && <p role="alert">{logoutError}</p>}
        <div className="topbar-account-card topbar-account-card-placeholder" aria-hidden="true" />
      </>}
    </div>}
  </div>;
}
