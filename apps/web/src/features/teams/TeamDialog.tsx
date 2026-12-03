import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ProjectMemberRole } from './teamStore';

export default function TeamDialog({ title, action, onClose, onSubmit, children, disabled = false, danger = false }: {
  title: string;
  action: string;
  onClose: () => void;
  onSubmit: (form: FormData) => void | Promise<void>;
  children: ReactNode;
  disabled?: boolean;
  danger?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      await onSubmit(new FormData(event.currentTarget));
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '無法儲存，請再試一次。');
    } finally {
      setLoading(false);
    }
  }

  return <dialog ref={ref} className="board-dialog" aria-labelledby="team-dialog-title" onCancel={event => { event.preventDefault(); if (!loading) onClose(); }}>
    <div className="section-heading">
      <h2 id="team-dialog-title">{title}</h2>
      <button type="button" className="icon-control" onClick={onClose} aria-label="關閉" disabled={loading}>×</button>
    </div>
    <form className="board-form team-form" onSubmit={submit}>
      {children}
      {error && <p role="alert">{error}</p>}
      <div className="team-dialog-actions">
        <button type="button" className="team-secondary" onClick={onClose} disabled={loading}>取消</button>
        <button type="submit" className={danger ? 'team-danger' : 'primary-button'} disabled={disabled || loading}>{loading ? '處理中…' : action}</button>
      </div>
    </form>
  </dialog>;
}

export function MemberQueue({ emails, setEmails, addLabel = '加入清單', roles, onRoleChange, onEmailAdded, onEmailRemoved }: {
  emails: string[];
  setEmails: (emails: string[]) => void;
  addLabel?: string;
  roles?: Record<string, ProjectMemberRole>;
  onRoleChange?: (email: string, role: ProjectMemberRole) => void;
  onEmailAdded?: (email: string) => void;
  onEmailRemoved?: (email: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');

  function enqueue() {
    const field = input.current;
    if (!field) return;
    const email = field.value.trim().toLowerCase();
    if (!email || !field.checkValidity()) {
      setError('請輸入有效的 Email。');
      return;
    }
    if (emails.includes(email)) {
      setError('此 Email 已在待新增清單中。');
      return;
    }
    setEmails([...emails, email]);
    onEmailAdded?.(email);
    field.value = '';
    setError('');
    field.focus();
  }

  return <div className="team-member-queue">
    <label htmlFor="queue-email">新增成員 Email</label>
    <div className="team-toolbar">
      <input ref={input} className="field-control" id="queue-email" type="email" placeholder="name@example.com"
        aria-invalid={error ? true : undefined} aria-describedby={error ? 'queue-email-error' : undefined}
        maxLength={254} onChange={() => setError('')} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); enqueue(); }
        }} />
      <button type="button" className="team-secondary" onClick={enqueue}>{addLabel}</button>
    </div>
    {error && <p id="queue-email-error" role="alert">{error}</p>}
    <h3>已新增成員</h3>
    {emails.length ? <ul>{emails.map(email => <li key={email}>
      <span>{email}</span>{roles && onRoleChange ? <select className="field-control" aria-label={`${email}的團隊角色`}
        value={roles[email] ?? '檢視者'} onChange={event => onRoleChange(email, event.target.value as ProjectMemberRole)}>
        <option value="編輯者">編輯者</option><option value="檢視者">檢視者</option>
      </select> : <small>檢視者</small>}
      <button type="button" className="icon-control" aria-label={`移除 ${email}`}
        onClick={() => { setEmails(emails.filter(item => item !== email)); onEmailRemoved?.(email); }}>×</button>
    </li>)}</ul> : <p className="notice">尚未加入成員。</p>}
  </div>;
}
