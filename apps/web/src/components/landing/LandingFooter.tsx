import { Link } from 'react-router';
import { ROUTES } from '../../app/routes';
import BrandLogo from '../ui/BrandLogo';
import './landingFooter.css';

export default function LandingFooter() {
  return <footer className="landing-footer">
    <div className="landing-footer-inner">
      <div className="landing-footer-main">
        <div className="landing-footer-brand">
          <a href="#top" aria-label="OVERDRIVE 官網首頁"><BrandLogo /></a>
          <p>讓想法有地方整理，讓團隊有方向前進。</p>
        </div>
        <nav aria-label="頁尾導覽"><h3>頁面導覽</h3>
          <a href="#features">產品特色</a>
          <a href="#templates">白板範本</a>
          <a href="#faq">常見問題</a>
        </nav>
        <nav aria-label="開始使用"><h3>開始使用</h3>
          <Link to={ROUTES.demo}>體驗範例白板</Link>
          <Link to={ROUTES.login}>登入</Link>
          <Link to={ROUTES.register}>註冊開始使用</Link>
        </nav>
      </div>
      <div className="landing-footer-bottom">
        <small>© {new Date().getFullYear()} OVERDRIVE</small>
        <a href="#top">回到頂部 <span aria-hidden="true">↑</span></a>
      </div>
    </div>
  </footer>;
}
