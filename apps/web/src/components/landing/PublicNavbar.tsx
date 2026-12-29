import { type Ref, useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { ROUTES } from '../../app/routes';
import BrandLogo from '../ui/BrandLogo';
import AccountMenu from '../layout/AccountMenu';
import { loadCurrentAccount } from '../../features/profile/api/registrationApi';
import { useAccountSession } from '../../features/profile/accountSessionStore';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';

const refresh = () => { void loadCurrentAccount().catch(() => { /* The session store exposes retry. */ }); };

export default function PublicNavbar({ navbarRef, brandSlotRef }: {
  navbarRef?: Ref<HTMLElement>;
  brandSlotRef?: Ref<HTMLDivElement>;
}) {
  const { language } = usePreferences();
  const auth = useAccountSession();
  const { pathname } = useLocation();
  const home = pathname === ROUTES.home;
  useEffect(() => {
    refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return <header className={`public-navbar${home ? '' : ' public-navbar-static'}`} ref={navbarRef}>
    <div className="public-brand-slot" ref={brandSlotRef}>
      <Link className="brand" to={ROUTES.home} aria-label={t(language, 'publicBrandHome')}>
        <span className="public-brand-full"><BrandLogo /></span>
        <span className="public-brand-compact"><BrandLogo compact /></span>
      </Link>
    </div>
    <nav aria-label={t(language, 'publicNavigation')}>
      <a href={`${home ? '' : ROUTES.home}#features`}>{t(language, 'publicFeatures')}</a>
      <a href={`${home ? '' : ROUTES.home}#templates`}>{t(language, 'publicTemplates')}</a>
      <a href={`${home ? '' : ROUTES.home}#faq`}>{t(language, 'publicFaq')}</a>
    </nav>
    <div className="team-toolbar public-auth-actions">
      {auth.status === 'loading' && <span className="public-auth-loading" role="status" aria-label={t(language, 'landingCheckingAuth')}>{t(language, 'landingLoading')}</span>}
      {auth.status === 'unavailable' && <AccountMenu unavailable onRetry={refresh} />}
      {auth.status === 'guest' && <><Link className="team-secondary public-auth-login" to={ROUTES.login}>{t(language, 'landingLogin')}</Link>
        <Link className="button-link public-auth-register" to={ROUTES.register}>{t(language, 'landingRegister')}</Link></>}
      {auth.status === 'member' && <AccountMenu account={auth.profile} onSignedOut={() => { /* Logout updates the shared session. */ }} />}
    </div>
  </header>;
}
