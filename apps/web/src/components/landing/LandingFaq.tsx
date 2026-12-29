import { useId } from 'react';
import { usePreferences } from '../../features/preferences/preferences';
import { t, type TranslationKey } from '../../features/preferences/translations';
import './landingFaq.css';

const questions: readonly { question: TranslationKey; answer: TranslationKey; note?: TranslationKey }[] = [
  { question: 'landingFaqCreateBoardQuestion', answer: 'landingFaqCreateBoardAnswer' },
  { question: 'landingFaqObjectsQuestion', answer: 'landingFaqObjectsAnswer' },
  { question: 'landingFaqSharingQuestion', answer: 'landingFaqSharingAnswer' },
  { question: 'landingFaqOfflineQuestion', answer: 'landingFaqOfflineAnswer' },
  { question: 'landingFaqBackupQuestion', answer: 'landingFaqBackupAnswer' },
  { question: 'landingFaqExecutionQuestion', answer: 'landingFaqExecutionAnswer' },
  { question: 'landingFaqCommentsQuestion', answer: 'landingFaqCommentsAnswer', note: 'landingFaqCommentsNote' },
];

export default function LandingFaq() {
  const id = useId();
  const { language } = usePreferences();
  return <section className="public-section public-faq" id="faq" aria-labelledby={`${id}-title`}>
    <h2 className="public-section-title" id={`${id}-title`}>{t(language, 'publicFaq')}</h2>
    <div className="faq-list">
      {questions.map((item, index) => <details key={item.question} className="faq-item" name={`${id}-accordion`} open={index === 0}>
        <summary className="faq-question" onKeyDown={event => {
          // Canvas shortcuts elsewhere on the page must not consume Space here.
          if (event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          const item = event.currentTarget.parentElement as HTMLDetailsElement;
          if (!event.repeat) item.open = !item.open;
        }}><span>{t(language, item.question)}</span></summary>
        <div className="faq-answer"><p>{t(language, item.answer)}</p>{item.note && <p><strong>{t(language, item.note)}</strong></p>}</div>
      </details>)}
    </div>
  </section>;
}
