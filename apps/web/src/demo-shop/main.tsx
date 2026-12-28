import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, Boxes, Check, CheckCircle2, Globe, Minus, Plus, ShoppingBag, Sparkles } from 'lucide-react';
import { updatePreferences, usePreferences } from '../features/preferences/preferences';
import { t, type TranslationKey } from '../features/preferences/translations';
import catalog from './catalog.json';
import './shop.css';

type Product = keyof typeof catalog;
type Status = 'ready' | 'sending' | 'accepted' | 'duplicate' | 'denied' | 'failed';
const names = { mouse: 'shopMouse', laptop: 'shopLaptop', batch: 'shopBatch' } as const;
const prices = new Intl.NumberFormat('zh-TW');
const batchSize = catalog.batch.laptops + catalog.batch.mice;
const amount = (n: number) => 'NT$ ' + prices.format(n);

function Shop() {
  const { language } = usePreferences();
  const label = (key: TranslationKey) => t(language, key);
  const [configured, setConfigured] = useState<boolean>();
  const [product, setProduct] = useState<Product>('mouse');
  const [quantity, setQuantity] = useState(catalog.mouse.quantity);
  const [status, setStatus] = useState<Status>('ready');
  const [eventId, setEventId] = useState('');
  const accepted = status === 'accepted' || status === 'duplicate';
  const failed = status === 'denied' || status === 'failed';
  const busy = status === 'sending';
  const total = product === 'batch'
    ? catalog.laptop.price * catalog.batch.laptops + catalog.mouse.price * catalog.batch.mice
    : catalog[product].price * quantity;

  useEffect(() => {
    document.title = t(language, 'shopBrand') + ' · ' + t(language, 'shopLabel');
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    fetch('/settings').then(r => r.json()).then(data => setConfigured(data.configured === true))
      .catch(() => setConfigured(false));
  }, []);

  function choose(next: Product) {
    setProduct(next);
    setQuantity(next === 'batch' ? 1 : catalog[next].quantity);
    setStatus('ready');
  }

  async function submit() {
    if (!configured || busy || accepted) return;
    const id = failed ? eventId : crypto.randomUUID();
    setEventId(id);
    setStatus('sending');
    try {
      const response = await fetch('/orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: id, product, quantity }),
        signal: AbortSignal.timeout(22000),
      });
      if (response.status !== 202) return setStatus(response.status === 422 ? 'denied' : 'failed');
      setStatus((await response.json()).duplicate ? 'duplicate' : 'accepted');
    } catch { setStatus('failed'); }
  }

  return <>
    <header><div className="shell">
      <div className="brand"><span><Sparkles size={21} /></span>{label('shopBrand')}</div>
      <button className="language" onClick={() => updatePreferences({ language: language === 'en' ? 'zh-TW' : 'en' })}>
        <Globe size={16} />{label('shopLanguage')}
      </button>
    </div></header>
    <main className="shell">
      <div className="caption"><i />{label('shopLabel')}</div>
      <h1>{label('shopChoose')}</h1>
      <p>{label('shopDescription')}</p>
      <div className="checkout">
        <section className="products" aria-label={label('shopChoose')}>
          {(['mouse', 'laptop'] as const).map(sku => <button
            key={sku} className="card" aria-pressed={product === sku} disabled={busy} onClick={() => choose(sku)}>
            <span className={'art ' + sku} /><span className="tick"><Check size={15} /></span>
            <strong>{label(names[sku])}</strong>
            <small>{label(sku === 'mouse' ? 'shopMouseDetail' : 'shopLaptopDetail')}</small>
            <b>{amount(catalog[sku].price)}</b>
          </button>)}
          <button className="card batch" aria-pressed={product === 'batch'} disabled={busy} onClick={() => choose('batch')}>
            <Boxes size={26} />
            <span><strong>{label('shopBatch')} · {t(language, 'shopOrders', { count: batchSize })}</strong>
              <small>{t(language, 'shopBatchDetail', { high: catalog.batch.laptops, other: catalog.batch.mice })}</small></span>
            <span className="tick"><Check size={15} /></span>
          </button>
        </section>
        <section className="summary" aria-labelledby="summary-title">
          <h2 id="summary-title"><ShoppingBag size={20} />{label('shopSummary')}</h2>
          <div className="line"><strong>{label(names[product])}</strong>
            <span>{product === 'batch' ? t(language, 'shopOrders', { count: batchSize }) : amount(catalog[product].price)}</span>
          </div>
          {product !== 'batch' && <div className="line"><span>{label('shopQuantity')}</span>
            <div className="stepper">
              <button aria-label={label('shopDecrease')} disabled={busy || quantity <= 1} onClick={() => { setQuantity(quantity - 1); setStatus('ready'); }}><Minus size={16} /></button>
              <output>{quantity}</output>
              <button aria-label={label('shopIncrease')} disabled={busy || quantity >= 99} onClick={() => { setQuantity(quantity + 1); setStatus('ready'); }}><Plus size={16} /></button>
            </div>
          </div>}
          <div className="line total"><strong>{label('shopTotal')}</strong><b>{amount(total)}</b></div>
          <div role="status" aria-live="polite">
            {accepted && <div className="notice success">
              <strong><CheckCircle2 size={18} />{label(status === 'accepted' ? 'shopAccepted' : 'shopDuplicate')}</strong>
              {label(product === 'batch' ? 'shopBatchId' : 'shopOrderId')} <code>{eventId}</code>
              {label('shopInspect')}
            </div>}
            {configured === false && <div className="notice">{label('shopPreview')}</div>}
            {failed && <div className="notice error"><AlertCircle size={16} /> {label(status === 'denied' ? 'shopDenied' : 'shopFailed')}</div>}
          </div>
          <button className="submit" disabled={!configured || busy}
            onClick={accepted ? () => choose(product) : submit}>
            {label(accepted ? 'shopNext' : failed ? 'shopRetry' : busy ? 'shopSending' : 'shopSubmit')}
            <ArrowRight size={18} />
          </button>
          <p>{label('shopSafety')}</p>
        </section>
      </div>
    </main>
  </>;
}

createRoot(document.getElementById('root')!).render(<Shop />);
