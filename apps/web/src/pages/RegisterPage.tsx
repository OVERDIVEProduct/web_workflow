import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Eye, EyeOff } from 'lucide-react';
import { ROUTES } from '../app/routes';
import { createAccount, verifyRegisteredAccount } from '../features/profile/api/registrationApi';

export default function RegisterPage({ signIn = false }: { signIn?: boolean }) {
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setError('');
    setPending(true);
    try {
      const credentials = {
        email: String(fields.get('email')),
        password: String(fields.get('password')),
      };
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
              autoComplete="email" placeholder="name@example.com" maxLength={254} required />
            <label htmlFor="registration-password">密碼</label>
            <div className="registration-password">
              <input className="field-control" id="registration-password" name="password"
                type={visible ? 'text' : 'password'} autoComplete={signIn ? 'current-password' : 'new-password'}
                aria-describedby="registration-password-hint" minLength={12} maxLength={128} required />
              <button className="icon-control" type="button" aria-label={visible ? '隱藏密碼' : '顯示密碼'} onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <small id="registration-password-hint">12 至 128 個字元</small>
            {!signIn && <>
              <label htmlFor="registration-name">暱稱</label>
              <input className="field-control" id="registration-name" name="displayName" autoComplete="nickname" maxLength={40} required />
            </>}
            {signIn && <div className="auth-utilities">
              <label><input type="checkbox" disabled />記住我</label>
              <button type="button" disabled>忘記密碼？</button>
            </div>}
            {error && <p className="registration-error" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={pending}>{pending ? '處理中…' : signIn ? '驗證帳號' : '確認註冊'}</button>
          </form>
          <div className="registration-alternatives">
            <Link to={signIn ? ROUTES.register : ROUTES.login}>{signIn ? '建立新帳號' : '已有帳號？驗證帳號'}</Link>
            <span>或</span>
            <div><button type="button" disabled>Google</button><button type="button" disabled>Apple</button></div>
            <small>{signIn ? '第三方登入尚未開放' : '第三方註冊尚未開放'}</small>
          </div>
        </>}
      </section>
    </main>
  </div>;
}
