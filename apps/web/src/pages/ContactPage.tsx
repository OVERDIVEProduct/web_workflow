import { useLayoutEffect } from 'react';
import { ArrowUpRight } from 'lucide-react';
import PublicNavbar from '../components/landing/PublicNavbar';
import LandingFooter from '../components/landing/LandingFooter';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';
import './contactPage.css';

const repositoryUrl = 'https://github.com/OVERDIVEProduct/web_workflow';

export default function ContactPage() {
  const { language } = usePreferences();
  useLayoutEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, []);

  return <div className="public-site contact-page" id="top" tabIndex={-1}>
    <PublicNavbar />
    <main className="contact-main" aria-labelledby="contact-title">
      <div className="contact-content">
        <h1 id="contact-title">{t(language, 'contactTitle')}</h1>
        <p className="contact-intro">{t(language, 'contactIntro')}</p>
        <section className="contact-repository" aria-labelledby="contact-repository-title">
          <img className="contact-github-icon" src="/images/brand/github.svg" width={56} height={56 * 96 / 98} alt="" aria-hidden="true" />
          <h2 id="contact-repository-title">OVERDIVEProduct / web_workflow</h2>
          <p>{t(language, 'contactRepositoryDescription')}</p>
          <div className="contact-actions">
            <a className="button-link" href={repositoryUrl} target="_blank" rel="noopener noreferrer">
              {t(language, 'contactVisitGithub')}<ArrowUpRight size={20} aria-hidden="true" />
            </a>
            <a className="team-secondary" href={`${repositoryUrl}/issues`} target="_blank" rel="noopener noreferrer">
              {t(language, 'contactIssues')}<ArrowUpRight size={20} aria-hidden="true" />
            </a>
          </div>
        </section>
      </div>
    </main>
    <LandingFooter />
  </div>;
}
