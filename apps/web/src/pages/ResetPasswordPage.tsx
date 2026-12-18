import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import BrandLogo from '../components/ui/BrandLogo';
import { ROUTES } from '../app/routes';
import { completePasswordReset } from '../features/profile/api/registrationApi';

function passwordError(password: string) {
  if (password.length < 8 || password.length > 32) return '密碼須為 8 至 32 個字元。';
  if (!/[A-Z]/.test(password)) return '密碼須包含至少一個大寫英文字母。';
  if (!/[a-z]/.test(password)) return '密碼須包含至少一個小寫英文字母。';
  if (!/[0-9]/.test(password)) return '密碼須包含至少一個數字。';
  return '';
}

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = passwordError(password);
    if (validationError) { setError(validationError); return; }
    if (password !== confirmation) { setError('新密碼與確認密碼不一致。'); return; }
    setPending(true);
    setError('');
    try {
      await completePasswordReset(token, password);
      setDone(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '目前無法重設密碼，請重新取得連結。');
    } finally {
      setPending(false);
    }
  }

  return <div className="registration-page">
    <header className="registration-bar"><Link className="brand" to={ROUTES.home} aria-label="OVERDRIVE 官網首頁"><BrandLogo /></Link></header>
    <main className="registration-main">
      <section className="registration-card" aria-labelledby="reset-password-title">
        <h1 id="reset-password-title">重設密碼</h1>
        {done ? <>
          <p role="status">密碼已更新，請使用新密碼登入。</p>
          <Link className="button-link" to={ROUTES.login}>返回登入</Link>
        </> : <>
          <p>請設定新的登入密碼。</p>
          <form className="registration-form" onSubmit={submit} aria-busy={pending}>
            <label htmlFor="reset-password-new">新密碼</label>
            <input className="field-control" id="reset-password-new" type="password" value={password}
              onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} maxLength={32} required />
            <small>8 至 32 個字元，須包含大寫字母、小寫字母及數字。</small>
            <label htmlFor="reset-password-confirm">確認新密碼</label>
            <input className="field-control" id="reset-password-confirm" type="password" value={confirmation}
              onChange={event => setConfirmation(event.target.value)} autoComplete="new-password" minLength={8} maxLength={32} required />
            {error && <p className="registration-error" role="alert">{error}</p>}
            <button className="primary-button registration-action-login" type="submit" disabled={pending || !token}>
              {pending ? '更新中…' : '更新密碼'}
            </button>
          </form>
          {!token && <p className="registration-error" role="alert">重設連結無效，請重新取得密碼重設信件。</p>}
          <Link className="verification-back-link" to={ROUTES.login}>返回登入</Link>
        </>}
      </section>
    </main>
  </div>;
}
