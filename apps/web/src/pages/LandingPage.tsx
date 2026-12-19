import { Link } from 'react-router';
import { ArrowRight, Boxes, Network, UsersRound } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ROUTES } from '../app/routes';
import BrandLogo from '../components/ui/BrandLogo';
import AccountMenu from '../components/layout/AccountMenu';
import { loadCurrentAccount, type AccountProfile } from '../features/profile/api/registrationApi';

type AuthState = { status: 'loading' | 'unavailable' } | { status: 'guest' } | { status: 'member'; profile: AccountProfile };

export default function LandingPage() {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const requestId = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    setAuth({ status: 'loading' });
    try {
      const profile = await loadCurrentAccount();
      if (request === requestId.current) setAuth(profile ? { status: 'member', profile } : { status: 'guest' });
    } catch {
      if (request === requestId.current) setAuth({ status: 'unavailable' });
    }
  }, []);
  useEffect(() => {
    void refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { requestId.current++; document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh]);

  return <div className="public-site">
    <header className="public-navbar">
      <Link className="brand" to={ROUTES.home} aria-label="OVERDRIVE 官網首頁">
        <BrandLogo />
      </Link>
      <nav aria-label="官網導覽">
        <a href="#features">產品特色</a><a href="#templates">模板介紹</a><a href="#faq">常見問題</a>
      </nav>
      <div className="team-toolbar">
        {auth.status === 'loading' && <span role="status" aria-label="正在確認登入狀態">載入中…</span>}
        {auth.status === 'unavailable' && <AccountMenu unavailable onRetry={() => void refresh()} />}
        {auth.status === 'guest' && <><Link className="team-secondary public-auth-login" to={ROUTES.login}>登入</Link>
          <Link className="button-link public-auth-register" to={ROUTES.register}>註冊</Link></>}
        {auth.status === 'member' && <AccountMenu account={auth.profile} onSignedOut={() => { requestId.current++; setAuth({ status: 'guest' }); }} />}
      </div>
    </header>
    <main>
      <section className="public-hero">
        <div className="public-hero-content">
          <h1>用一張白板，和團隊一起完成工作流程</h1>
          <p>在同一個畫布整理想法、連接節點，和協作者一起查看結果。</p>
          <div className="team-toolbar">
            {auth.status === 'guest' && <>
              <Link className="button-link" to={ROUTES.demo}>探索範例</Link>
              <Link className="team-secondary" to={ROUTES.register}>開始使用</Link>
            </>}
            {auth.status === 'member' && <Link className="button-link" to={ROUTES.dashboard}>前往工作區</Link>}
            <a className="team-secondary" href="#features">了解更多</a>
          </div>
        </div>
        <div className="public-hero-preview" aria-hidden="true">
          <span>Manual Trigger</span><ArrowRight size={20} /><span>HTTP Request</span><ArrowRight size={20} /><span>Output</span>
        </div>
      </section>
      <section className="public-section" id="features">
        <h2 className="public-section-title">產品特色</h2>
        <article className="public-feature">
          <div className="public-feature-visual" aria-hidden="true"><Network size={72} strokeWidth={1.25} /></div>
          <div><h3>視覺化工作流程</h3><p>以節點組合工作步驟，在白板上查看每一步的輸入與輸出。</p></div>
        </article>
        <article className="public-feature public-feature-reverse">
          <div className="public-feature-visual" aria-hidden="true"><UsersRound size={72} strokeWidth={1.25} /></div>
          <div><h3>共享協作白板</h3><p>邀請成員進入同一張白板，一起編輯節點與連線。</p></div>
        </article>
      </section>
      <section className="public-section" id="templates">
        <h2 className="public-section-title">模板介紹</h2>
        <div className="panel public-template">
          <Boxes size={28} aria-hidden="true" />
          <div><h3>示範工作流程</h3><p>從手動觸發、HTTP Request 到 Output，了解節點如何傳遞資料。</p></div>
          <Link className="team-secondary" to={ROUTES.demo}>開啟範例白板</Link>
        </div>
      </section>
      <section className="public-section" id="faq">
        <h2 className="public-section-title">常見問題</h2>
        <details className="panel"><summary>如何邀請協作者？</summary><p>在白板右上角按「邀請協作」複製連結。</p></details>
        <details className="panel"><summary>如何開始建立白板？</summary><p>進入工作區，在側欄選擇「建立白板」。</p></details>
      </section>
    </main>
  </div>;
}
