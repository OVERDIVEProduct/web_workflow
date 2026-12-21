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
  const brandSlot = useRef<HTMLDivElement>(null);
  const heroBrand = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const header = navbar.current;
    const slot = brandSlot.current;
    const source = heroBrand.current;
    if (!header || !slot || !source) return;
    const title = source.parentElement?.querySelector('h1');
    const logo = slot.querySelector<HTMLElement>('.brand');
    const mobile = window.matchMedia('(max-width: 680px)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let origin = { left: 0, top: 0, width: 156 };
    const render = () => {
      frame = 0;
      const target = slot.getBoundingClientRect();
      const distance = Math.max(1, origin.top - target.top);
      const progress = mobile.matches || reducedMotion.matches ? 1 : Math.min(1, Math.max(0, window.scrollY / distance));
      header.style.setProperty('--brand-progress', String(progress));
      if (logo) {
        const x = (origin.left - target.left) * (1 - progress);
        const y = Math.max(0, origin.top - window.scrollY - target.top);
        const scale = 1 + (origin.width / Math.max(1, target.width) - 1) * (1 - progress);
        logo.style.transform = progress === 1 ? 'none' : `translate(${x}px, ${y}px) scale(${scale})`;
      }
    };
    const measure = () => {
      if (title) source.style.width = `${title.getBoundingClientRect().width}px`;
      const rect = source.getBoundingClientRect();
      origin = { left: rect.left, top: rect.top + window.scrollY, width: rect.width };
      header.parentElement?.style.setProperty('--public-navbar-offset', `${Math.ceil(header.getBoundingClientRect().height) + 16}px`);
      render();
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(render); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(source);
    if (title) observer.observe(title);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);
    mobile.addEventListener('change', measure);
    reducedMotion.addEventListener('change', measure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
      mobile.removeEventListener('change', measure);
      reducedMotion.removeEventListener('change', measure);
    };
  }, []);
  return <div className="public-site" id="top" tabIndex={-1}>
    <header className="public-navbar" ref={navbar}>
      <div className="public-brand-slot" ref={brandSlot}>
      <Link className="brand" to={ROUTES.home} aria-label="OVERDRIVE 官網首頁">
        <span className="public-brand-full"><BrandLogo /></span>
        <span className="public-brand-compact"><BrandLogo compact /></span>
      </Link>
      </div>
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
          <div className="public-hero-brand" ref={heroBrand} aria-hidden="true"><BrandLogo /></div>
          <h1>把想法放在一起<br />讓團隊一起往前</h1>
          <p>用白板整理討論，用節點串起工作，讓每個下一步都更清楚。</p>
          <div className="team-toolbar">
            <Link className={auth.status === 'member' ? 'team-secondary' : 'button-link'} to={ROUTES.demo}>{auth.status === 'guest' ? '立即體驗白板' : '體驗範例白板'}</Link>
            {auth.status === 'guest' && <Link className="button-link" to={ROUTES.register}>註冊開始使用</Link>}
            {auth.status === 'member' && <Link className="button-link" to={ROUTES.dashboard}>前往工作區</Link>}
            {auth.status !== 'guest' && <a className="team-secondary" href="#features">探索產品特色</a>}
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
