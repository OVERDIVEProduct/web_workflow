import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { Check, LockKeyhole, Maximize2, X } from 'lucide-react';
import { paidTemplate } from '../../../../../packages/shared/src/templateAccess.js';
import { usePreferences } from '../preferences/preferences';
import { t, type TranslationKey } from '../preferences/translations';
import { boardTemplates, templatePreview } from '../workflow/templates/catalog';
import { TemplateThumbnail } from '../workflow/templates/TemplateCards';
import { createTestOrder, loadOrder, PaymentApiError } from './api/paymentApi';
import { useTemplateAccess, type TemplateAccessState } from './useTemplateAccess';
import { ROUTES } from '../../app/routes';
import './templateUnlock.css';

const descriptions: Record<string, TranslationKey> = {
  'mind-map': 'unlockMindMap',
  'learning-map': 'unlockLearningMap',
  'journey-map': 'unlockJourneyMap',
};

export function ResumedTemplatePurchase({ templateId, onClose }: { templateId: string; onClose: () => void }) {
  const access = useTemplateAccess();
  return <TemplateUnlockDialog templateId={templateId} access={access} onClose={onClose} />;
}

export default function TemplateUnlockDialog({ templateId, access, onClose }: {
  templateId: string; access: TemplateAccessState; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [orderFailed, setOrderFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [policy, setPolicy] = useState(false);
  const submitting = useRef(false);
  const active = useRef(true);
  const product = paidTemplate(templateId)!;
  const { language } = usePreferences();
  const template = templatePreview(boardTemplates.find(item => item.id === templateId)!, language);
  const unlocked = access.unlocked.includes(templateId);
  useEffect(() => {
    active.current = true;
    const previous = document.activeElement;
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      active.current = false; dialog?.close();
      requestAnimationFrame(() => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); });
    };
  }, []);

  async function buy() {
    if (submitting.current || !access.online) return;
    if (access.status === 'anonymous') {
      sessionStorage.setItem('overdrive:template-purchase-intent', JSON.stringify({ templateId, returnTo: location.pathname }));
      onClose(); navigate(ROUTES.login); return;
    }
    if (!access.checkoutEnabled || access.status !== 'ready') return;
    submitting.current = true; setBusy(true); setOrderFailed(false);
    try {
      // Retain one order per account/product through uncertain network responses.
      const draftKey = `overdrive:template-order:${access.account}:${product.id}`;
      const requestKey = `${draftKey}:request`;
      let orderId = sessionStorage.getItem(draftKey);
      if (orderId) {
        const old = await loadOrder(orderId);
        if (old.status === 'paid') {
          await access.refresh();
          sessionStorage.removeItem(draftKey); sessionStorage.removeItem(requestKey);
          return;
        }
      } else {
        const key = sessionStorage.getItem(requestKey) ?? crypto.randomUUID();
        sessionStorage.setItem(requestKey, key);
        const order = await createTestOrder(product.productId, key);
        orderId = order.id; sessionStorage.setItem(draftKey, orderId);
      }
      sessionStorage.setItem(`overdrive:order-return:${orderId}`, location.pathname);
      if (!active.current) return;
      onClose(); navigate(ROUTES.order(orderId));
    } catch (reason) {
      if (!active.current) return;
      setOrderFailed(true);
      if (reason instanceof PaymentApiError && reason.status === 409) void access.refresh();
    } finally { submitting.current = false; if (active.current) setBusy(false); }
  }

  return createPortal(<dialog ref={ref} className="template-unlock-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    onClick={event => { const rect = ref.current!.getBoundingClientRect(); if (event.target === ref.current &&
      (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) onClose(); }}>
    <button type="button" className="template-unlock-close" aria-label={t(language, 'unlockClose')} onClick={onClose}><X size={20} /></button>
    <div className={`template-unlock-layout${expanded ? ' is-expanded' : ''}`}>
      <button type="button" className="template-unlock-preview" aria-label={expanded ? t(language, 'unlockShrinkLabel') : t(language, 'unlockExpandLabel')}
        aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <TemplateThumbnail template={template} /><span><Maximize2 size={15} />{expanded ? t(language, 'unlockShrink') : t(language, 'unlockExpand')}</span>
      </button>
      <section className="template-unlock-details" aria-busy={busy || access.status === 'loading'}>
        <span className="template-unlock-label">{unlocked ? <Check size={16} /> : <LockKeyhole size={16} />}{unlocked ? t(language, 'editorUnlocked') : t(language, 'unlockPaid')}</span>
        <h2 id={titleId}>{t(language, unlocked ? 'unlockSuccess' : 'unlockTitle', { name: template.name })}</h2>
        <p>{t(language, descriptions[templateId])}</p>
        <div className="template-unlock-price">500 <span>{t(language, 'unlockCurrency')}</span></div>
        <p className="template-unlock-lifetime">{t(language, 'unlockLifetime')}</p>
        <ul><li>{t(language, 'unlockPersonal')}</li><li>{t(language, 'unlockUnlimited')}</li><li>{t(language, 'unlockOfflineUse')}</li></ul>
        {access.environment === 'stage' && <p className="template-unlock-notice">{t(language, 'unlockStage')}</p>}
        <button type="button" className="template-unlock-policy" aria-expanded={policy} onClick={() => setPolicy(value => !value)}>{t(language, 'unlockRefund')}</button>
        {policy && <p className="template-unlock-notice">{t(language, 'unlockPolicy')}</p>}
        {!access.online && <p role="status">{t(language, 'unlockOffline')}</p>}
        {access.status === 'loading' && <p role="status">{t(language, 'unlockLoading')}</p>}
        {access.status === 'ready' && !access.checkoutEnabled && !unlocked && <p role="status">{t(language, 'unlockUnavailable')}</p>}
        {(orderFailed || access.error) && <p className="template-unlock-error" role="alert">{t(language, orderFailed ? 'unlockOrderError' : 'unlockAccessError')}</p>}
        <div className="template-unlock-actions">
          <button type="button" className="template-unlock-secondary" onClick={onClose}>{t(language, 'unlockLater')}</button>
          {unlocked ? <button type="button" className="template-unlock-primary" onClick={onClose}>{t(language, 'unlockUse')}</button>
            : access.status === 'error' ? <button type="button" className="template-unlock-primary" disabled={!access.online} onClick={() => void access.refresh()}>{t(language, 'editorRetry')}</button>
            : <button type="button" className="template-unlock-primary" disabled={busy || !access.online || access.status === 'loading' ||
                (access.status === 'ready' && !access.checkoutEnabled)} onClick={() => void buy()}>
                {busy ? t(language, 'unlockBusy') : access.status === 'anonymous' ? t(language, 'unlockLogin') : t(language, 'unlockBuy')}</button>}
        </div>
      </section>
    </div>
  </dialog>, document.body);
}
