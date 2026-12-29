import { lazy, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import DeferredFeatureVisual from './DeferredFeatureVisual';
import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';
import './productFeatures.css';

const FeatureBoard = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.FeatureBoard })));
const CollaborationDemo = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.CollaborationDemo })));
const CommentsDemo = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.CommentsDemo })));
const ExecutionDemo = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.ExecutionDemo })));

const tabs = [
  { label: 'landingCommentsTab', title: 'landingCommentsTitle', description: 'landingCommentsDescription', points: ['landingCommentsPointLocation', 'landingCommentsPointStatus'], demoLabel: '留言討論功能示意，僅供展示' },
  { label: 'landingResultsTab', title: 'landingResultsTitle', description: 'landingResultsDescription', points: ['landingResultsPointData', 'landingResultsPointStatus'], demoLabel: '執行結果功能示意，僅供展示' },
  { label: 'landingPresentationTab', title: 'landingPresentationTitle', description: 'landingPresentationDescription', points: ['landingPresentationPointFocus', 'landingPresentationPointFit'], demoLabel: '預覽展示功能示意，僅供展示' },
] as const;

export default function ProductFeatures() {
  const [active, setActive] = useState(0);
  const { language } = usePreferences();
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <section className="public-section product-features" id="features" aria-labelledby={`${id}-title`}>
    <h2 className="public-section-title" id={`${id}-title`}>{t(language, 'publicFeatures')}</h2>
    <article className="public-feature feature-row">
      <DeferredFeatureVisual><FeatureBoard proposal /></DeferredFeatureVisual>
      <div className="feature-copy"><h3>{t(language, 'landingBoardTitle')}</h3><p>{t(language, 'landingBoardDescription')}</p></div>
    </article>
    <article className="public-feature public-feature-reverse feature-row">
      <div className="feature-row-visual"><DeferredFeatureVisual><FeatureBoard workflow /></DeferredFeatureVisual></div>
      <div className="feature-copy"><h3>{t(language, 'landingWorkflowTitle')}</h3><p>{t(language, 'landingWorkflowDescription')}</p></div>
    </article>
    <article className="public-feature feature-row">
      <DeferredFeatureVisual collaboration><CollaborationDemo /></DeferredFeatureVisual>
      <div className="feature-copy"><h3>{t(language, 'landingCollaborationTitle')}</h3><p>{t(language, 'landingCollaborationDescription')}</p></div>
    </article>
    <div className="feature-tour">
      <div className="feature-tabs" role="tablist" aria-label={t(language, 'landingMoreFeatures')}>
        {tabs.map((tab, index) => <button key={tab.label} type="button" role="tab" id={`${id}-tab-${index}`} aria-selected={index === active} aria-controls={`${id}-panel-${index}`} tabIndex={index === active ? 0 : -1} ref={element => { buttons.current[index] = element; }}
          onClick={() => setActive(index)} onKeyDown={event => {
            let next: number;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault(); setActive(next); buttons.current[next]?.focus();
          }}>{t(language, tab.label)}</button>)}
      </div>
      {tabs.map((tab, index) => <div key={tab.label} role="tabpanel" id={`${id}-panel-${index}`} aria-labelledby={`${id}-tab-${index}`} hidden={index !== active} tabIndex={0}>
        {index === active && <div className="feature-tour-content">
          <div className="feature-copy"><h3>{t(language, tab.title)}</h3><p>{t(language, tab.description)}</p><ul>{tab.points.map(point => <li key={point}><Check size={16} aria-hidden="true" />{t(language, point)}</li>)}</ul></div>
          <div className="feature-tour-demo" role="img" aria-label={tab.demoLabel}>
            <div className="feature-tour-static" inert>
              <DeferredFeatureVisual tour>{index === 0 ? <CommentsDemo /> : index === 1 ? <ExecutionDemo /> : <FeatureBoard presentation />}</DeferredFeatureVisual>
            </div>
          </div>
        </div>}
      </div>)}
    </div>
  </section>;
}
