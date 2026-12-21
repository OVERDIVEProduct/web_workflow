import { useId } from 'react';
import { Link } from 'react-router';
import { ROUTES } from '../../app/routes';
import { TemplateThumbnail } from '../../features/workflow/templates/TemplateCards';
import { boardTemplates } from '../../features/workflow/templates/catalog';
import './landingTemplates.css';

const freeTemplates = [
  { id: 'flowchart', description: '把工作步驟與判斷分支畫清楚' },
  { id: 'org-chart', description: '整理團隊分工與組織關係' },
  { id: 'timeline', description: '安排專案階段與重要里程碑' },
];

export default function LandingTemplates() {
  const id = useId();
  return <section className="landing-templates" id="templates" aria-labelledby={`${id}-title`}>
    <div className="public-section landing-template-content">
    <h2 className="public-section-title" id={`${id}-title`}>白板範本</h2>
    <div className="landing-template-grid">
      {freeTemplates.map(item => {
        const template = boardTemplates.find(template => template.id === item.id)!;
        return <article key={item.id} className="landing-template-item">
          <figure><TemplateThumbnail template={template} /><figcaption><h3>{template.name}</h3><p>{item.description}</p></figcaption></figure>
        </article>;
      })}
    </div>
    </div>
    <div className="landing-template-banner">
      <div className="landing-template-cta"><h3>還想看更多？</h3><Link className="button-link" to={ROUTES.demo}>立即體驗</Link></div>
    </div>
  </section>;
}
