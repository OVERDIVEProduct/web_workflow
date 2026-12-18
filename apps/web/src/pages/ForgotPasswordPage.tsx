import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import BrandLogo from '../components/ui/BrandLogo';
import { ROUTES } from '../app/routes';
import { requestPasswordReset } from '../features/profile/api/registrationApi';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setMessage('');
    try {
      await requestPasswordReset(email.trim());
      setMessage('如果這個 Email 已註冊，重設密碼連結會寄到你的信箱。連結 15 分鐘內有效，且只能使用一次。');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '目前無法送出請求，請稍後再試。');
    } finally {
      setPending(false);
    }
  }

  return <div className="registration-page">
    <header className="registration-bar"><Link className="brand" to={ROUTES.home} aria-label="OVERDRIVE 官網首頁"><BrandLogo /></Link></header>
    <main className="registration-main">
      <section className="registration-card" aria-labelledby="forgot-password-title">
        <h1 id="forgot-password-title">忘記密碼</h1>
        <p>輸入註冊 Email，我們會寄送密碼重設連結。</p>
        <form className="registration-form" onSubmit={submit} aria-busy={pending}>
          <label htmlFor="forgot-password-email">Email</label>
          <input className="field-control" id="forgot-password-email" type="email" value={email}
            onChange={event => setEmail(event.target.value)} autoComplete="email" maxLength={254} required />
          {error && <p className="registration-error" role="alert">{error}</p>}
          {message && <p className="registration-success" role="status">{message}</p>}
          <button className="primary-button registration-action-login" type="submit" disabled={pending}>
            {pending ? '寄送中…' : '寄送重設連結'}
          </button>
        </form>
        <Link className="verification-back-link" to={ROUTES.login}>返回登入</Link>
      </section>
    </main>
  </div>;
}
