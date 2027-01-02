import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { safeOrderReturn } from '../features/payments/orderPresentation';
import { safePageReturn } from '../features/errors/loginReturn';
import { Eye, EyeOff } from 'lucide-react';
import { ROUTES } from '../app/routes';
import BrandLogo from '../components/ui/BrandLogo';
import { AuthRequestError, completeGoogleSignIn, createAccount, getGoogleVerification, verifyGoogleCode, verifyRegisteredAccount } from '../features/profile/api/registrationApi';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';
import { apiBaseUrl } from '../features/profile/api/apiBase';
import { paidTemplate } from '../../../../packages/shared/src/templateAccess.js';

function pendingTemplateReturn() {
  try {
    const intent = JSON.parse(sessionStorage.getItem('overdrive:template-purchase-intent') ?? 'null');
    if (paidTemplate(intent?.templateId) && typeof intent?.returnTo === 'string' && /^\/workflows(?:\/[^/?#]+)?$/.test(intent.returnTo)) return intent.returnTo;
  } catch { /* invalid intent */ }
  return null;
}

function isValidRegistrationEmail(email: string) {
  if (email.length > 254) return false;
  const [localPart, domain] = email.split('@');
  if (!localPart || localPart.length > 64 || !domain || localPart.startsWith('.') ||
      localPart.endsWith('.') || localPart.includes('..')) return false;
  return /^[A-Z0-9._%+-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,}$/i.test(email);
}

function getRegistrationPasswordError(password: string) {
  if (password.length < 8 || password.length > 32) return '密碼須為 8 至 32 個字元。';
  if (!/[A-Z]/.test(password)) return '密碼須包含至少一個大寫英文字母。';
  if (!/[a-z]/.test(password)) return '密碼須包含至少一個小寫英文字母。';
  if (!/[0-9]/.test(password)) return '密碼須包含至少一個數字。';
  return '';
}

export default function RegisterPage({ signIn = false }: { signIn?: boolean }) {
  const navigate = useNavigate();
  const { language } = usePreferences();
  const operation = signIn ? 'login' : 'register';
  const [authFailure, setAuthFailure] = useState<AuthRequestError | null>(null);
  const [cooldowns, setCooldowns] = useState({ login: 0, register: 0 });
  const [clock, setClock] = useState(Date.now());
  const remaining = Math.max(0, Math.ceil((cooldowns[operation] - clock) / 1000));
  useEffect(() => {
    if (!remaining) return;
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [remaining]);
  useEffect(() => { setError(''); setAuthFailure(null); setClock(Date.now()); }, [signIn]);
  const [orderReturn] = useState(() => {
    try { return safePageReturn(new URLSearchParams(location.search).get('returnTo')) ?? safePageReturn(sessionStorage.getItem('overdrive:login-return')) ?? safeOrderReturn(sessionStorage.getItem('overdrive:orders-return')); }
    catch { return null; }
  });
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [googleVerification, setGoogleVerification] = useState<{ email: string; expiresAt: string } | null>(null);
  const successDestination = orderReturn ?? (signIn && !googleVerification ? ROUTES.dashboard : null);
  const [verificationCode, setVerificationCode] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  useEffect(() => {
    if (orderReturn) {
      try { sessionStorage.setItem('overdrive:login-return', orderReturn); } catch { /* return URL remains in this component */ }
    }
  }, [orderReturn]);
  useEffect(() => {
    if (success && successDestination) {
      try { sessionStorage.removeItem('overdrive:orders-return'); sessionStorage.removeItem('overdrive:login-return'); } catch { /* navigation is still available */ }
      navigate(successDestination, { replace: true });
    }
  }, [success, successDestination, navigate]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('google') === 'verify') {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
      setPending(true);
      getGoogleVerification().then(setGoogleVerification).catch(failure => {
        setError(failure instanceof Error ? failure.message : '無法載入驗證流程，請重新使用 Google 登入。');
      }).finally(() => setPending(false));
    } else if (params.get('google') === 'complete') {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
      setPending(true);
      completeGoogleSignIn().then(() => setSuccess(true)).catch(failure => {
        setError(failure instanceof Error ? failure.message : 'Google 登入失敗，請稍後再試。');
      }).finally(() => setPending(false));
    } else if (params.has('google_error')) {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
      setError('Google 登入未完成，請重新操作。');
    }
  }, []);

  function startGoogleSignIn() {
    setError('');
    window.location.assign(`${apiBaseUrl}/auth/google`);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || Date.now() < cooldowns[operation]) return;
    setAuthFailure(null);
    const form = event.currentTarget;
    const fields = new FormData(form);
    setError('');
    const credentials = {
      email: String(fields.get('email')).trim(),
      password: String(fields.get('password')),
    };
    if (!signIn && !isValidRegistrationEmail(credentials.email)) {
      setError('請輸入有效的 Email，例如 name@gmail.com 或 name@yahoo.com。');
      return;
    }
    if (!signIn) {
      const passwordError = getRegistrationPasswordError(credentials.password);
      if (passwordError) {
        setError(passwordError);
        return;
      }
    }

    setPending(true);
    try {
      if (signIn) await verifyRegisteredAccount({ ...credentials, rememberMe });
      else await createAccount({ ...credentials, displayName: String(fields.get('displayName')) });
      form.reset();
      setSuccess(true);
    } catch (failure) {
      if (failure instanceof AuthRequestError) {
        setAuthFailure(failure);
        setClock(Date.now());
        setCooldowns(current => ({ ...current, [operation]: Date.now() + failure.retryAfter * 1000 }));
      } else setError(failure instanceof TypeError ? '無法連線到註冊服務，請稍後再試。' :
        failure instanceof Error ? failure.message : '註冊失敗，請稍後再試。');
    } finally {
      setPending(false);
    }
  }

  async function submitGoogleVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = verificationCode.toUpperCase();
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(code)) {
      setError('請輸入 8 碼英數驗證碼。');
      return;
    }
    setError('');
    setPending(true);
    try {
      await verifyGoogleCode(code);
      setSuccess(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '驗證失敗，請稍後再試。');
    } finally {
      setPending(false);
    }
  }

  return <div className="registration-page">
    <header className="registration-bar">
      <Link className="brand" to={ROUTES.home} aria-label="OVERDRIVE 官網首頁">
        <BrandLogo />
      </Link>
    </header>
    <main className="registration-main">
      <section className="registration-card" aria-labelledby="registration-title">
        <h1 id="registration-title">{success ? (googleVerification ? '登入成功' : '帳號已套用') : signIn ? '登入' : '註冊'}</h1>
        {success ? <>
          <p role="status">{googleVerification ? 'Google 帳號已完成驗證，現在可以進入白板。' : '重新進入白板後，協作者名單會顯示你的註冊暱稱。'}</p>
          <Link className="button-link" to={ROUTES.profile}>查看帳號資訊</Link>
          {pendingTemplateReturn() && <Link className="button-link" to={pendingTemplateReturn()!}>返回範本購買</Link>}
        </> : googleVerification ? <>
          <p>我們已將 8 碼驗證碼寄到<br /><strong>{googleVerification.email}</strong></p>
          <form className="registration-form verification-form" onSubmit={submitGoogleVerification} aria-busy={pending}>
            <label htmlFor="google-verification-code">登入驗證碼</label>
            <input className="field-control verification-code-input" id="google-verification-code" name="code"
              value={verificationCode} onChange={event => setVerificationCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
              inputMode="text" autoComplete="one-time-code" autoCapitalize="characters" maxLength={8}
              placeholder="XXXXXXXX" aria-describedby="google-verification-hint" required autoFocus />
            <small id="google-verification-hint">驗證碼有效期限為 10 分鐘，請留意英文字母與數字的大小寫。</small>
            {error && <p className="registration-error" role="alert">{error}</p>}
            <button className="primary-button registration-action-login" type="submit" disabled={pending || verificationCode.length !== 8}>
              {pending ? '驗證中…' : '驗證並登入'}
            </button>
          </form>
          <Link className="verification-back-link" to={ROUTES.login}>返回登入</Link>
        </> : <>
          <p>{signIn ? '驗證帳號以在白板顯示註冊暱稱' : '建立您的新帳號'}</p>
          <form className="registration-form" onSubmit={submit} aria-busy={pending}>
            <label htmlFor="registration-email">Email</label>
            <input className="field-control" id="registration-email" name="email" type="email"
              autoComplete="email" placeholder="name@gmail.com" maxLength={254} required />
            {!signIn && <small id="registration-email-hint">請輸入有效格式，例如 name@gmail.com 或 name@yahoo.com。</small>}
            <label htmlFor="registration-password">密碼</label>
            <div className="registration-password">
              <input className="field-control" id="registration-password" name="password"
                type={visible ? 'text' : 'password'} autoComplete={signIn ? 'current-password' : 'new-password'}
                aria-describedby="registration-password-hint" minLength={signIn ? 1 : 8} maxLength={signIn ? 128 : 32} required />
              <button className="icon-control" type="button" aria-label={visible ? '隱藏密碼' : '顯示密碼'} onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <small id="registration-password-hint">
              {signIn ? '請輸入註冊時使用的密碼。' : '8 至 32 個字元，須包含大寫字母、小寫字母及數字。'}
            </small>
            {!signIn && <>
              <label htmlFor="registration-name">暱稱</label>
              <input className="field-control" id="registration-name" name="displayName" autoComplete="nickname" maxLength={40} required />
            </>}
            {signIn && <div className="auth-utilities">
              <label><input type="checkbox" checked={rememberMe} onChange={event => setRememberMe(event.target.checked)} />記住我</label>
              <Link to={ROUTES.forgotPassword}>忘記密碼？</Link>
            </div>}
            {error && <p className="registration-error" role="alert">{error}</p>}
            <button className="primary-button registration-action-register"
              type="submit" disabled={pending || remaining > 0}>{pending ? '處理中…' : signIn ? '登入' : '註冊'}</button>
            {(authFailure || remaining > 0) && <p className="registration-error" role="status" aria-live="polite">
              {remaining > 0 ? t(language, authFailure?.code === 'AUTH_BUSY' ? 'authBusyRetry' : signIn ? 'authLoginRetry' : 'authRegisterRetry', { seconds: remaining })
                : t(language, authFailure?.code === 'AUTH_INVALID_REQUEST' ? 'authInvalidRequest' : 'authRetryReady')}
            </p>}
          </form>
          <div className="registration-alternatives">
            <Link className="registration-switch registration-action-login"
              to={signIn ? ROUTES.register : ROUTES.login}>
              {signIn ? '註冊' : '登入'}
            </Link>
            <span>或</span>
            <div><button type="button" onClick={startGoogleSignIn}>Google</button></div>
          </div>
        </>}
      </section>
    </main>
  </div>;
}
