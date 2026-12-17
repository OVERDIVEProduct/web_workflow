import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { Check, LockKeyhole, Maximize2, X } from 'lucide-react';
import { paidTemplate } from '../../../../../packages/shared/src/templateAccess.js';
import { boardTemplates } from '../workflow/templates/catalog';
import { TemplateThumbnail } from '../workflow/templates/TemplateCards';
import { createTestOrder, loadOrder, PaymentApiError } from './api/paymentApi';
import { useTemplateAccess, type TemplateAccessState } from './useTemplateAccess';
import { ROUTES } from '../../app/routes';
import './templateUnlock.css';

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
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [policy, setPolicy] = useState(false);
  const submitting = useRef(false);
  const active = useRef(true);
  const product = paidTemplate(templateId)!;
  const template = boardTemplates.find(item => item.id === templateId)!;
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
    submitting.current = true; setBusy(true); setError('');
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
      setError(reason instanceof Error ? reason.message : '無法建立訂單，請重試。');
      if (reason instanceof PaymentApiError && reason.status === 409) void access.refresh();
    } finally { submitting.current = false; if (active.current) setBusy(false); }
  }

  return createPortal(<dialog ref={ref} className="template-unlock-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    onClick={event => { const rect = ref.current!.getBoundingClientRect(); if (event.target === ref.current &&
      (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) onClose(); }}>
    <button type="button" className="template-unlock-close" aria-label="關閉付費解鎖視窗" onClick={onClose}><X size={20} /></button>
    <div className={`template-unlock-layout${expanded ? ' is-expanded' : ''}`}>
      <button type="button" className="template-unlock-preview" aria-label={expanded ? '縮小範本預覽' : '放大範本預覽'}
        aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <TemplateThumbnail template={template} /><span><Maximize2 size={15} />{expanded ? '縮小預覽' : '放大預覽'}</span>
      </button>
      <section className="template-unlock-details" aria-busy={busy || access.status === 'loading'}>
        <span className="template-unlock-label">{unlocked ? <Check size={16} /> : <LockKeyhole size={16} />}{unlocked ? '已解鎖' : '付費範本'}</span>
        <h2 id={titleId}>{unlocked ? `已成功解鎖${product.name}` : `解鎖${product.name}`}</h2>
        <p>{product.description}</p>
        <div className="template-unlock-price">500 <span>元</span></div>
        <p className="template-unlock-lifetime">一次購買，永久使用</p>
        <ul><li>個人帳號專屬授權</li><li>不限白板及新增數量</li><li>支援離線使用</li></ul>
        {access.environment === 'stage' && <p className="template-unlock-notice">目前為綠界測試環境，僅開通測試授權；請使用測試卡。</p>}
        <button type="button" className="template-unlock-policy" aria-expanded={policy} onClick={() => setPolicy(value => !value)}>退款政策</button>
        {policy && <p className="template-unlock-notice">退款申請需要網路連線。退款期限與核准條件尚未定案，目前未開放線上申請。</p>}
        {!access.online && <p role="status">購買需要網路連線，已解鎖範本仍可離線使用。</p>}
        {access.status === 'loading' && <p role="status">正在確認範本權限…</p>}
        {access.status === 'ready' && !access.checkoutEnabled && !unlocked && <p role="status">購買服務尚未開放。</p>}
        {(error || access.error) && <p className="template-unlock-error" role="alert">{error || access.error}</p>}
        <div className="template-unlock-actions">
          <button type="button" className="template-unlock-secondary" onClick={onClose}>稍後再說</button>
          {unlocked ? <button type="button" className="template-unlock-primary" onClick={onClose}>立即使用</button>
            : access.status === 'error' ? <button type="button" className="template-unlock-primary" disabled={!access.online} onClick={() => void access.refresh()}>重新查詢</button>
            : <button type="button" className="template-unlock-primary" disabled={busy || !access.online || access.status === 'loading' ||
                (access.status === 'ready' && !access.checkoutEnabled)} onClick={() => void buy()}>
                {busy ? '建立訂單中…' : access.status === 'anonymous' ? '登入並購買' : '立即購買'}</button>}
        </div>
      </section>
    </div>
  </dialog>, document.body);
}
