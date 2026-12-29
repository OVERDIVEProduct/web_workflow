import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';

export default function TeamDialog({ title, action, onClose, onSubmit, children, disabled = false, danger = false }: {
  title: string;
  action: string;
  onClose: () => void;
  onSubmit: (form: FormData) => void | Promise<void>;
  children: ReactNode;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { language } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || disabled) return;
    setLoading(true);
    setError('');
    try {
      await onSubmit(new FormData(event.currentTarget));
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t(language, 'saveFailedRetry'));
    } finally {
      setLoading(false);
    }
  }

  return <dialog ref={ref} className="board-dialog" aria-labelledby="team-dialog-title" onCancel={event => { event.preventDefault(); if (!loading) onClose(); }}>
    <div className="section-heading">
      <h2 id="team-dialog-title">{title}</h2>
      <button type="button" className="icon-control" onClick={onClose} aria-label={t(language, 'close')} disabled={loading}>×</button>
    </div>
    <form className="board-form team-form" onSubmit={submit}>
      {children}
      {error && <p role="alert">{error}</p>}
      <div className="team-dialog-actions">
        <button type="button" className="team-secondary" onClick={onClose} disabled={loading}>{t(language, 'cancel')}</button>
        <button type="submit" className={danger ? 'team-danger' : 'primary-button'} disabled={disabled || loading}>{loading ? t(language, 'processing') : action}</button>
      </div>
    </form>
  </dialog>;
}

export function MemberQueue({ emails, setEmails, address, setAddress, addLabel }: {
  address: string;
  setAddress: (address: string) => void;
  emails: string[];
  setEmails: (emails: string[]) => void;
  addLabel?: string;
}) {
  const { language } = usePreferences();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');

  function enqueue() {
    const field = input.current;
    if (!field) return;
    const email = field.value.trim().toLowerCase();
    if (!email || !field.checkValidity()) {
      setError(t(language, 'validEmailRequired'));
      return;
    }
    if (emails.includes(email)) {
      setError(t(language, 'emailAlreadyQueued'));
      return;
    }
    setEmails([...emails, email]);
    setAddress('');
    setError('');
    field.focus();
  }

  return <div className="team-member-queue">
    <label htmlFor="queue-email">{t(language, 's26EmailLabel')}</label>
    <div className="team-toolbar">
      <input ref={input} className="field-control" id="queue-email" value={address} type="email" placeholder="name@example.com"
        aria-invalid={error ? true : undefined} aria-describedby={error ? 'queue-email-error' : address.trim() ? 'queue-email-help' : undefined}
        maxLength={254} onChange={event => { setAddress(event.target.value); setError(''); }} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); enqueue(); }
        }} />
      <button type="button" className="team-secondary" onClick={enqueue}>{addLabel ?? t(language, 'addToList')}</button>
    </div>
    {error ? <p id="queue-email-error" role="alert">{error}</p> : address.trim() &&
      <p className="notice" id="queue-email-help">{t(language, 'teamUnqueuedEmail')}</p>}
    <h3>{t(language, 'queuedMembers')}</h3>
    {emails.length ? <ul>{emails.map(email => <li key={email}>
      <span>{email}</span>
        <button type="button" className="icon-control" aria-label={t(language, 'removeEmail', { email })}
        onClick={() => setEmails(emails.filter(item => item !== email))}>×</button>
    </li>)}</ul> : <p className="notice">{t(language, 'noMembersAdded')}</p>}
  </div>;
}
