import { useId } from 'react';
import { Link } from 'react-router';
import { ROUTES } from '../../app/routes';
import { TemplateThumbnail } from '../../features/workflow/templates/TemplateCards';
import { boardTemplates } from '../../features/workflow/templates/catalog';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';
import './landingTemplates.css';

const freeTemplates = [
  { id: 'flowchart', name: 'boardModeFlowchart', description: 'landingFlowchartDescription' },
  { id: 'org-chart', name: 'editorOrgChart', description: 'landingOrgChartDescription' },
  { id: 'timeline', name: 'editorTimeline', description: 'landingTimelineDescription' },
] as const;

export default function LandingTemplates() {
  const id = useId();
  const { language } = usePreferences();
  return <section className="landing-templates" id="templates" aria-labelledby={`${id}-title`}>
    <div className="public-section landing-template-content">
    <h2 className="public-section-title" id={`${id}-title`}>{t(language, 'publicTemplates')}</h2>
    <div className="landing-template-grid">
      {freeTemplates.map(item => {
        const template = boardTemplates.find(template => template.id === item.id)!;
        return <article key={item.id} className="landing-template-item">
          <figure><TemplateThumbnail template={template} /><figcaption><h3>{t(language, item.name)}</h3><p>{t(language, item.description)}</p></figcaption></figure>
        </article>;
      })}
    </div>
    </div>
    <div className="landing-template-banner">
      <div className="landing-template-cta"><h3>{t(language, 'landingTemplatesExplore')}</h3><Link className="button-link" to={ROUTES.demo}>{t(language, 'landingTemplatesTry')}</Link></div>
    </div>
  </section>;
}
