import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import BrandLogo from '../components/ui/BrandLogo';
import { ROUTES } from '../app/routes';
import { PasswordResetRequestError, requestPasswordReset } from '../features/profile/api/registrationApi';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';
import { CsrfOriginError } from '../features/security/csrf';

export default function ForgotPasswordPage() {
  const { language } = usePreferences();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<'limited' | 'invalid' | 'unavailable' | 'origin' | ''>('');
  const [remaining, setRemaining] = useState(0);
  const [retryAt, setRetryAt] = useState(0);
  const submitting = useRef(false);
  useEffect(() => {
    const update = () => setRemaining(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)));
    update();
    if (retryAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      update();
      if (retryAt <= Date.now()) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || Date.now() < retryAt) return;
    submitting.current = true;
    setPending(true);
    setError('');
    setAccepted(false);
    try {
      await requestPasswordReset(email.trim());
      setAccepted(true);
      setRemaining(60);
      setRetryAt(Date.now() + 60000);
    } catch (failure) {
      setError(failure instanceof CsrfOriginError ? 'origin' : failure instanceof PasswordResetRequestError ? failure.code : 'unavailable');
      if (failure instanceof PasswordResetRequestError && failure.code === 'limited') {
        setRemaining(failure.retryAfter);
        setRetryAt(Date.now() + failure.retryAfter * 1000);
      }
    } finally {
      setPending(false);
      submitting.current = false;
    }
  }

  return <div className="registration-page">
    <header className="registration-bar"><Link className="brand" to={ROUTES.home} aria-label={t(language, 'resetHome')}><BrandLogo /></Link></header>
    <main className="registration-main">
      <section className="registration-card" aria-labelledby="forgot-password-title">
        <h1 id="forgot-password-title">{t(language, 'resetForgotTitle')}</h1>
        <p>{t(language, 'resetInstructions')}</p>
        <form className="registration-form" onSubmit={submit} aria-busy={pending}>
          <label htmlFor="forgot-password-email">{t(language, 'resetEmail')}</label>
          <input className="field-control" id="forgot-password-email" type="email" value={email}
            onChange={event => setEmail(event.target.value)} autoComplete="email" maxLength={254} required />
          {error && <p className="registration-error" role="alert">{t(language, error === 'origin' ? 'csrfOriginDenied' : error === 'limited' ? 'resetLimited' : error === 'invalid' ? 'resetInvalid' : 'resetUnavailable')}</p>}
          {accepted && <p className="registration-success" role="status">{t(language, 'resetAccepted')}</p>}
          {remaining > 0 && <p className="reset-cooldown">{t(language, 'resetCooldown', { seconds: remaining })}</p>}
          <button className="primary-button registration-action-login" type="submit" disabled={pending || remaining > 0}>
            {t(language, pending ? 'resetSubmitting' : 'resetSend')}
          </button>
        </form>
        <Link className="verification-back-link" to={ROUTES.login}>{t(language, 'resetBack')}</Link>
      </section>
    </main>
  </div>;
}
