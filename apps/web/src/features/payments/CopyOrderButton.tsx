import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export default function CopyOrderButton({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(id); setCopied(true); setFailed(false); }
    catch { setFailed(true); }
  }
  return <span className="order-copy-wrap">
    <button type="button" className="order-copy" aria-label={`複製訂單編號 ${id}`} title={copied ? '已複製' : '複製訂單編號'} onClick={() => void copy()}>
      {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
    </button>
    <span className="order-copy-feedback" role="status">{failed ? '無法複製，請選取編號手動複製。' : copied ? '已複製' : ''}</span>
  </span>;
}
