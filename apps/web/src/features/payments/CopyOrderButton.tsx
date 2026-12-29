import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export default function CopyOrderButton({ id }: { id: string }) {
  const { language } = usePreferences();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(id); setCopied(true); setFailed(false); }
    catch { setFailed(true); }
  }
  return <span className="order-copy-wrap">
    <button type="button" className="order-copy" aria-label={t(language, 'orderCopyId', { id })} title={copied ? t(language, 'resultCopied') : t(language, 'orderCopy')} onClick={() => void copy()}>
      {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
    </button>
    <span className="order-copy-feedback" role="status">{failed ? t(language, 'orderCopyFailed') : copied ? t(language, 'resultCopied') : ''}</span>
  </span>;
}
