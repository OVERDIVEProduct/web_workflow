import { Link, NavLink, useLocation } from 'react-router';
import { ROUTES } from '../../app/routes';
import BrandLogo from '../ui/BrandLogo';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';
import './landingFooter.css';

export default function LandingFooter() {
  const { language } = usePreferences();
  const { pathname } = useLocation();
  const home = pathname === ROUTES.home;
  return <footer className="landing-footer">
    <div className="landing-footer-inner">
      <div className="landing-footer-main">
        <div className="landing-footer-brand">
          <a href={home ? '#top' : ROUTES.home} aria-label={t(language, 'publicBrandHome')}><BrandLogo /></a>
          <p>{t(language, 'publicTagline')}</p>
        </div>
        <nav aria-label={t(language, 'publicFooterNavigation')}><h3>{t(language, 'publicPageNavigation')}</h3>
          <a href={`${home ? '' : ROUTES.home}#features`}>{t(language, 'publicFeatures')}</a>
          <a href={`${home ? '' : ROUTES.home}#templates`}>{t(language, 'publicTemplates')}</a>
          <a href={`${home ? '' : ROUTES.home}#faq`}>{t(language, 'publicFaq')}</a>
          <NavLink to={ROUTES.contact}>{t(language, 'contactTitle')}</NavLink>
        </nav>
        <nav aria-label={t(language, 'publicGetStarted')}><h3>{t(language, 'publicGetStarted')}</h3>
          <Link to={ROUTES.demo}>{t(language, 'landingDemo')}</Link>
          <Link to={ROUTES.login}>{t(language, 'landingLogin')}</Link>
          <Link to={ROUTES.register}>{t(language, 'landingGetStarted')}</Link>
        </nav>
      </div>
      <div className="landing-footer-bottom">
        <small>© {new Date().getFullYear()} OVERDRIVE</small>
      </div>
    </div>
  </footer>;
}
