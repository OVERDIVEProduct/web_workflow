import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Eye, EyeOff } from 'lucide-react';
import { ROUTES } from '../app/routes';
import { completeGoogleSignIn, createAccount, verifyRegisteredAccount } from '../features/profile/api/registrationApi';
import { apiBaseUrl } from '../features/profile/api/apiBase';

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
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('google') === 'complete') {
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
      if (signIn) await verifyRegisteredAccount(credentials);
      else await createAccount({ ...credentials, displayName: String(fields.get('displayName')) });
      form.reset();
      setSuccess(true);
    } catch (failure) {
      setError(failure instanceof TypeError ? '無法連線到註冊服務，請稍後再試。' :
        failure instanceof Error ? failure.message : '註冊失敗，請稍後再試。');
    } finally {
      setPending(false);
    }
  }

  return <div className="registration-page">
    <header className="registration-bar">
      <Link className="brand" to={ROUTES.home}>
        <span className="brand-mark"><img src="/images/navigation/zap.svg" width={18} height={18} alt="" /></span>
        LooGoo
      </Link>
    </header>
    <main className="registration-main">
      <section className="registration-card" aria-labelledby="registration-title">
        <h1 id="registration-title">{success ? '帳號已套用' : signIn ? '登入' : '註冊'}</h1>
        {success ? <>
          <p role="status">重新進入白板後，協作者名單會顯示你的註冊暱稱。</p>
          <Link className="button-link" to={ROUTES.profile}>查看帳號資訊</Link>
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
              <label><input type="checkbox" disabled />記住我</label>
              <button type="button" disabled>忘記密碼？</button>
            </div>}
            {error && <p className="registration-error" role="alert">{error}</p>}
            <button className={`primary-button ${signIn ? 'registration-action-login' : 'registration-action-register'}`}
              type="submit" disabled={pending}>{pending ? '處理中…' : signIn ? '登入' : '註冊'}</button>
          </form>
          <div className="registration-alternatives">
            <Link className={`registration-switch ${signIn ? 'registration-action-register' : 'registration-action-login'}`}
              to={signIn ? ROUTES.register : ROUTES.login}>
              {signIn ? '註冊' : '登入'}
            </Link>
            <span>或</span>
            <div><button type="button" onClick={startGoogleSignIn}>Google</button><button type="button" disabled>Apple</button></div>
            <small>{signIn ? 'Google 登入可用；Apple 登入尚未開放' : 'Google 可建立帳號；Apple 註冊尚未開放'}</small>
          </div>
        </>}
      </section>
    </main>
  </div>;
}
