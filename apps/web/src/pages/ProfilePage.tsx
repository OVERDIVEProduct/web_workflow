import { Link } from "react-router";
import { ROUTES } from "../app/routes";
import PageTitle from "../components/ui/PageTitle";
import { getRegisteredAccountDetails } from "../features/profile/api/registrationApi";

export default function ProfilePage() {
  const account = getRegisteredAccountDetails();

  return (
    <div className="page-container">
      <PageTitle
        title="使用者帳號資訊"
        actions={
          <div className="board-filters">
            <Link className="button-link" to={ROUTES.login}>
              {account?.email ? "切換帳號" : "驗證註冊帳號"}
            </Link>
            {!account && <Link to={ROUTES.register}>註冊帳號</Link>}
          </div>
        }
      />
      <div className="panel profile-layout">
        <div className="profile-photo-actions">
          <div className="profile-avatar">
            <img
              src="/images/navigation/user.svg"
              width={48}
              height={48}
              alt="預設頭像"
            />
          </div>
          <button
            className="team-secondary"
            type="button"
            disabled
            title="頭像上傳尚未開放"
          >
            編輯頭像
          </button>
        </div>
        {account ? (
          <div className="form-panel">
            <label htmlFor="profile-display-name">註冊暱稱</label>
            <input
              className="field-control"
              id="profile-display-name"
              value={account.displayName}
              readOnly
            />
            <label htmlFor="profile-email">註冊 Email</label>
            <input
              className="field-control"
              id="profile-email"
              value={account.email ?? ""}
              readOnly
              placeholder="請驗證帳號以顯示 Email"
            />
            {!account.email && (
              <p className="notice">驗證後即可在此分頁查看完整的註冊資料。</p>
            )}
            <fieldset className="profile-password-preview" disabled>
              <label htmlFor="profile-password">目前密碼</label>
              <input
                className="field-control"
                id="profile-password"
                type="password"
              />
              <label htmlFor="profile-new-password">新密碼</label>
              <input
                className="field-control"
                id="profile-new-password"
                type="password"
              />
              <label htmlFor="profile-confirm-password">確認新密碼</label>
              <input
                className="field-control"
                id="profile-confirm-password"
                type="password"
              />
              <p className="notice">頭像與密碼變更尚未開放。</p>
              <button className="primary-button" type="button">
                儲存
              </button>
            </fieldset>
          </div>
        ) : (
          <p className="notice">請先驗證註冊帳號，即可查看暱稱和 Email。</p>
        )}
      </div>
    </div>
  );
}
