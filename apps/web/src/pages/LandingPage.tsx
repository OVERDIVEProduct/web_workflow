import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ROUTES } from '../app/routes';
import BrandLogo from '../components/ui/BrandLogo';
import AccountMenu from '../components/layout/AccountMenu';
import { loadCurrentAccount, type AccountProfile } from '../features/profile/api/registrationApi';
import HeroAnimation from '../components/landing/HeroAnimation';
import ProductFeatures from '../components/landing/ProductFeatures';
import LandingFaq from '../components/landing/LandingFaq';
import LandingTemplates from '../components/landing/LandingTemplates';
import LandingFooter from '../components/landing/LandingFooter';

type AuthState = { status: 'loading' | 'unavailable' } | { status: 'guest' } | { status: 'member'; profile: AccountProfile };

export default function LandingPage() {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const requestId = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    setAuth({ status: 'loading' });
    try {
      const profile = await loadCurrentAccount();
      if (request === requestId.current) setAuth(profile ? { status: 'member', profile } : { status: 'guest' });
    } catch {
      if (request === requestId.current) setAuth({ status: 'unavailable' });
    }
  }, []);
  useEffect(() => {
    void refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { requestId.current++; document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh]);

  const navbar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = navbar.current;
    if (!header) return;
    const update = () => header.parentElement?.style.setProperty('--public-navbar-offset', `${Math.ceil(header.getBoundingClientRect().height) + 16}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return <div className="public-site" id="top" tabIndex={-1}>
    <header className="public-navbar" ref={navbar}>
      <Link className="brand" to={ROUTES.home} aria-label="OVERDRIVE 官網首頁">
        <BrandLogo />
      </Link>
      <nav aria-label="官網導覽">
        <a href="#features">產品特色</a><a href="#templates">白板範本</a><a href="#faq">常見問題</a>
      </nav>
      <div className="team-toolbar">
        {auth.status === 'loading' && <span role="status" aria-label="正在確認登入狀態">載入中…</span>}
        {auth.status === 'unavailable' && <AccountMenu unavailable onRetry={() => void refresh()} />}
        {auth.status === 'guest' && <><Link className="team-secondary public-auth-login" to={ROUTES.login}>登入</Link>
          <Link className="button-link public-auth-register" to={ROUTES.register}>註冊</Link></>}
        {auth.status === 'member' && <AccountMenu account={auth.profile} onSignedOut={() => { requestId.current++; setAuth({ status: 'guest' }); }} />}
      </div>
    </header>
    <main>
      <section className="public-hero">
        <div className="public-hero-content">
          <h1>把想法放在一起，讓團隊一起往前</h1>
          <p>用白板整理討論，用節點串起工作，讓每個下一步都更清楚。</p>
          <div className="team-toolbar">
            <Link className={auth.status === 'member' ? 'team-secondary' : 'button-link'} to={ROUTES.demo}>體驗範例白板</Link>
            {auth.status === 'guest' && <Link className="button-link" to={ROUTES.register}>註冊開始使用</Link>}
            {auth.status === 'member' && <Link className="button-link" to={ROUTES.dashboard}>前往工作區</Link>}
            <a className="team-secondary" href="#features">探索產品特色</a>
            {auth.status === 'guest' && <Link className="public-workspace-link" to={ROUTES.dashboard}>前往工作區 <ArrowRight size={15} /></Link>}
          </div>
        </div>
        <HeroAnimation />
      </section>
      <ProductFeatures />
      <LandingTemplates />
      <LandingFaq />
    </main>
    <LandingFooter />
  </div>;
}
