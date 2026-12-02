import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ROUTES } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import {
  changeAccountPassword,
  loadAccountProfile,
  saveAccountProfile,
  uploadAccountAvatar,
  type AccountProfile,
} from '../features/profile/api/registrationApi';
import { apiBaseUrl } from '../features/profile/api/apiBase';

function passwordError(password: string) {
  if (password.length < 8 || password.length > 32) return '密碼須為 8 至 32 個字元。';
  if (!/[A-Z]/.test(password)) return '密碼須包含至少一個大寫英文字母。';
  if (!/[a-z]/.test(password)) return '密碼須包含至少一個小寫英文字母。';
  if (!/[0-9]/.test(password)) return '密碼須包含至少一個數字。';
  return '';
}

export default function ProfilePage() {
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [avatarMessage, setAvatarMessage] = useState('');
  const [avatarVersion, setAvatarVersion] = useState(Date.now());
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadAccountProfile().then(account => {
      setProfile(account);
      setDisplayName(account.displayName);
    }).catch(() => setNeedsLogin(true)).finally(() => setLoading(false));
  }, []);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingProfile(true);
    setProfileMessage('');
    try {
      const updated = await saveAccountProfile(displayName.trim());
      setProfile(updated);
      setDisplayName(updated.displayName);
      setProfileMessage('暱稱已更新。');
    } catch (failure) {
      setProfileMessage(failure instanceof Error ? failure.message : '暱稱更新失敗。');
    } finally {
      setSavingProfile(false);
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const newPassword = String(fields.get('newPassword') ?? '');
    const confirmPassword = String(fields.get('confirmPassword') ?? '');
    const validationError = passwordError(newPassword);
    if (validationError) {
      setPasswordMessage(validationError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage('新密碼與確認密碼不一致。');
      return;
    }

    setSavingPassword(true);
    setPasswordMessage('');
    try {
      await changeAccountPassword({
        currentPassword: profile?.hasPassword ? String(fields.get('currentPassword') ?? '') : undefined,
        newPassword,
        confirmPassword,
      });
      form.reset();
      setProfile(current => current ? { ...current, hasPassword: true } : current);
      setPasswordMessage('密碼已更新。');
    } catch (failure) {
      setPasswordMessage(failure instanceof Error ? failure.message : '密碼更新失敗。');
    } finally {
      setSavingPassword(false);
    }
  }

  async function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setAvatarMessage('請選擇 PNG、JPG 或 WebP 圖片。');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setAvatarMessage('頭像大小需小於或等於 2 MB。');
      return;
    }
    setSavingAvatar(true);
    setAvatarMessage('');
    try {
      await uploadAccountAvatar(file);
      setProfile(current => current ? { ...current, hasAvatar: true } : current);
      setAvatarVersion(Date.now());
      setAvatarMessage('頭像已更新。');
    } catch (failure) {
      setAvatarMessage(failure instanceof Error ? failure.message : '頭像上傳失敗。');
    } finally {
      setSavingAvatar(false);
    }
  }

  return (
    <div className="page-container">
      <PageTitle
        title="使用者帳號資訊"
        actions={<div className="board-filters">
          <Link className="button-link" to={ROUTES.login}>{profile ? '切換帳號' : '登入帳號'}</Link>
          {!profile && <Link to={ROUTES.register}>註冊帳號</Link>}
        </div>}
      />

      {loading ? <p className="notice" role="status">正在載入帳號資訊…</p> : needsLogin || !profile ? (
        <div className="panel profile-login-prompt">
          <p>請先登入或使用 Google 驗證帳號，才能編輯個人資訊。</p>
          <Link className="button-link" to={ROUTES.login}>前往登入</Link>
        </div>
      ) : (
        <div className="panel profile-layout">
          <div className="profile-photo-actions">
            <div className="profile-avatar">
              <img
                src={profile.hasAvatar ? `${apiBaseUrl}/api/account/avatar?v=${avatarVersion}` : '/images/navigation/user.svg'}
                crossOrigin="use-credentials"
                width={profile.hasAvatar ? 96 : 48}
                height={profile.hasAvatar ? 96 : 48}
                alt={profile.hasAvatar ? `${profile.displayName} 的頭像` : '預設頭像'}
              />
            </div>
            <input ref={fileInput} className="profile-file-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadAvatar} />
            <button className="team-secondary" type="button" disabled={savingAvatar} onClick={() => fileInput.current?.click()}>
              {savingAvatar ? '上傳中…' : '編輯頭像'}
            </button>
            <small>PNG、JPG 或 WebP，最大 2 MB</small>
            {avatarMessage && <p className="profile-feedback" role="status">{avatarMessage}</p>}
          </div>

          <div className="profile-edit-sections">
            <form className="form-panel" onSubmit={saveProfile}>
              <label htmlFor="profile-display-name">暱稱</label>
              <input className="field-control" id="profile-display-name" value={displayName} maxLength={40}
                onChange={event => setDisplayName(event.target.value)} required />
              <label htmlFor="profile-email">註冊 Email</label>
              <input className="field-control" id="profile-email" value={profile.email} readOnly />
              {profileMessage && <p className="profile-feedback" role="status">{profileMessage}</p>}
              <button className="primary-button" type="submit" disabled={savingProfile}>
                {savingProfile ? '儲存中…' : '儲存個人資料'}
              </button>
            </form>

            <form className="form-panel profile-password-form" onSubmit={savePassword}>
              <h2>修改密碼</h2>
              {profile.hasPassword ? <>
                <label htmlFor="profile-current-password">目前密碼</label>
                <input className="field-control" id="profile-current-password" name="currentPassword" type="password" autoComplete="current-password" required />
              </> : <p className="notice">此帳號使用 Google 登入，目前尚未設定網站密碼。輸入新密碼即可新增密碼登入方式。</p>}
              <label htmlFor="profile-new-password">新密碼</label>
              <input className="field-control" id="profile-new-password" name="newPassword" type="password"
                autoComplete="new-password" minLength={8} maxLength={32} required />
              <label htmlFor="profile-confirm-password">確認新密碼</label>
              <input className="field-control" id="profile-confirm-password" name="confirmPassword" type="password"
                autoComplete="new-password" minLength={8} maxLength={32} required />
              <small>8 至 32 個字元，須包含大寫字母、小寫字母及數字。</small>
              {passwordMessage && <p className="profile-feedback" role="status">{passwordMessage}</p>}
              <button className="primary-button" type="submit" disabled={savingPassword}>
                {savingPassword ? '更新中…' : '更新密碼'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
