import { Link } from 'react-router';
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { ROUTES } from '../app/routes';
import BrandLogo from '../components/ui/BrandLogo';
import AccountMenu from '../components/layout/AccountMenu';
import { loadCurrentAccount } from '../features/profile/api/registrationApi';
import { useAccountSession } from '../features/profile/accountSessionStore';
import HeroAnimation from '../components/landing/HeroAnimation';
import ProductFeatures from '../components/landing/ProductFeatures';
import LandingFaq from '../components/landing/LandingFaq';
import LandingTemplates from '../components/landing/LandingTemplates';
import LandingFooter from '../components/landing/LandingFooter';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

function ActionSlot({ labels, children }: { labels: string[]; children?: ReactNode }) {
  return <div className="public-action-slot">
    {labels.map(label => <span key={label} className="button-link public-action-measure" aria-hidden="true">{label}</span>)}
    {children}
  </div>;
}

// Revalidation preserves confirmed UI; API responses publish to the shared store.
const refresh = () => { void loadCurrentAccount().catch(() => { /* The store exposes unavailable and retry. */ }); };

export default function LandingPage() {
  const { language } = usePreferences();
  const auth = useAccountSession();
  const confirmed = auth.status === 'member' || auth.status === 'guest';
  useEffect(() => {
    refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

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
      <div className="team-toolbar public-auth-actions">
        {auth.status === 'loading' && <span className="public-auth-loading" role="status" aria-label={t(language, 'landingCheckingAuth')}>{t(language, 'landingLoading')}</span>}
        {auth.status === 'unavailable' && <AccountMenu unavailable onRetry={() => void refresh()} />}
        {auth.status === 'guest' && <><Link className="team-secondary public-auth-login" to={ROUTES.login}>{t(language, 'landingLogin')}</Link>
          <Link className="button-link public-auth-register" to={ROUTES.register}>{t(language, 'landingRegister')}</Link></>}
        {auth.status === 'member' && <AccountMenu account={auth.profile} onSignedOut={() => { /* Logout already updates the shared session. */ }} />}
      </div>
    </header>
    <main>
      <section className="public-hero">
        <div className="public-hero-content">
          <div className="public-hero-brand" ref={heroBrand} aria-hidden="true"><BrandLogo /></div>
          <h1>把想法放在一起<br />讓團隊一起往前</h1>
          <p>用白板整理討論，用節點串起工作，讓每個下一步都更清楚。</p>
          <div className="team-toolbar public-hero-actions">
            <ActionSlot labels={[t(language, 'landingTryDemo'), t(language, 'landingDemo')]}>
              {confirmed ? <Link className={auth.status === 'member' ? 'team-secondary' : 'button-link'} to={ROUTES.demo}>{t(language, auth.status === 'guest' ? 'landingTryDemo' : 'landingDemo')}</Link> : <span className="public-action-placeholder" aria-hidden="true" />}
            </ActionSlot>
            <ActionSlot labels={[t(language, 'landingGetStarted'), t(language, 'landingWorkspace')]}>
              {auth.status === 'guest' && <Link className="button-link" to={ROUTES.register}>{t(language, 'landingGetStarted')}</Link>}
              {auth.status === 'member' && <Link className="button-link" to={ROUTES.dashboard}>{t(language, 'landingWorkspace')}</Link>}
              {!confirmed && <span className="public-action-placeholder" aria-hidden="true" />}
            </ActionSlot>
            <div className="public-feature-action">
              {auth.status === 'member' ? <a className="team-secondary" href="#features">{t(language, 'landingExplore')}</a> : <span className="team-secondary" aria-hidden="true">{t(language, 'landingExplore')}</span>}
            </div>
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
