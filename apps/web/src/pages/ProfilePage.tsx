import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router';
import { Pencil, X } from 'lucide-react';
import { ROUTES } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import UserAvatar from '../components/ui/UserAvatar';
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

const avatarPreviewSize = 280;
const avatarOutputSize = 512;
type AvatarDraft = {
  src: string;
  fileType: string;
  baseWidth: number;
  baseHeight: number;
  zoom: number;
  x: number;
  y: number;
};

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
  const [avatarDraft, setAvatarDraft] = useState<AvatarDraft | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const avatarDialog = useRef<HTMLDialogElement>(null);
  const avatarImage = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);

  useEffect(() => {
    if (avatarDraft && avatarDialog.current && !avatarDialog.current.open) avatarDialog.current.showModal();
  }, [avatarDraft]);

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

  function closeAvatarDialog() {
    if (avatarDraft) URL.revokeObjectURL(avatarDraft.src);
    setAvatarDraft(null);
  }

  function prepareAvatarCrop(file: File) {
    const src = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const coverScale = Math.max(avatarPreviewSize / image.naturalWidth, avatarPreviewSize / image.naturalHeight);
      setAvatarDraft({
        src,
        fileType: file.type,
        baseWidth: image.naturalWidth * coverScale,
        baseHeight: image.naturalHeight * coverScale,
        zoom: 1,
        x: 0,
        y: 0,
      });
    };
    image.onerror = () => {
      URL.revokeObjectURL(src);
      setAvatarMessage('無法讀取這張圖片。');
    };
    image.src = src;
  }

  function updateAvatarPosition(x: number, y: number, draft: AvatarDraft) {
    const maxX = Math.max(0, (draft.baseWidth * draft.zoom - avatarPreviewSize) / 2);
    const maxY = Math.max(0, (draft.baseHeight * draft.zoom - avatarPreviewSize) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }

  function startAvatarDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!avatarDraft) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startY: event.clientY, x: avatarDraft.x, y: avatarDraft.y };
  }

  function moveAvatarDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || !avatarDraft) return;
    const position = updateAvatarPosition(drag.x + event.clientX - drag.startX, drag.y + event.clientY - drag.startY, avatarDraft);
    setAvatarDraft(current => current ? { ...current, ...position } : current);
  }

  function endAvatarDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = null;
  }

  async function saveAvatarCrop() {
    if (!avatarDraft || !avatarImage.current) return;
    setSavingAvatar(true);
    setAvatarMessage('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = avatarOutputSize;
      canvas.height = avatarOutputSize;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('目前瀏覽器不支援圖片裁切。');
      const scale = avatarOutputSize / avatarPreviewSize;
      const width = avatarDraft.baseWidth * avatarDraft.zoom * scale;
      const height = avatarDraft.baseHeight * avatarDraft.zoom * scale;
      context.drawImage(avatarImage.current, (avatarOutputSize - width) / 2 + avatarDraft.x * scale,
        (avatarOutputSize - height) / 2 + avatarDraft.y * scale, width, height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, avatarDraft.fileType, .92));
      if (!blob) throw new Error('無法建立裁切後的圖片。');
      await uploadAccountAvatar(new File([blob], 'avatar.' + (avatarDraft.fileType === 'image/png' ? 'png' : avatarDraft.fileType === 'image/webp' ? 'webp' : 'jpg'), { type: avatarDraft.fileType }));
      setProfile(current => current ? { ...current, hasAvatar: true } : current);
      setAvatarVersion(Date.now());
      setAvatarMessage('頭像已更新。');
      closeAvatarDialog();
    } catch (failure) {
      setAvatarMessage(failure instanceof Error ? failure.message : '頭像上傳失敗。');
    } finally {
      setSavingAvatar(false);
    }
  }

  function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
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
    setAvatarMessage('');
    prepareAvatarCrop(file);
  }

  return (
    <div className="page-container">
      <PageTitle
        title="使用者帳號資訊"
        actions={!profile ? <div className="board-filters">
          <Link className="button-link" to={ROUTES.login}>登入帳號</Link>
          <Link to={ROUTES.register}>註冊帳號</Link>
        </div> : undefined}
      />

      {loading ? <p className="notice" role="status">正在載入帳號資訊…</p> : needsLogin || !profile ? (
        <div className="panel profile-login-prompt">
          <p>請先登入或使用 Google 驗證帳號，才能編輯個人資訊。</p>
          <Link className="button-link" to={ROUTES.login}>前往登入</Link>
        </div>
      ) : (
        <div className="profile-sections">
          <section className="panel profile-section profile-account-section" aria-labelledby="profile-account-title">
            <h2 id="profile-account-title">個人資料</h2>
            <div className="profile-account-content">
              <div className="profile-photo-actions">
                <div className="profile-avatar">
                  <UserAvatar
                    kind="member" identity={profile.id}
                    src={profile.hasAvatar ? `${apiBaseUrl}/api/account/avatar?v=${avatarVersion}` : undefined}
                    crossOrigin="use-credentials"
                    width={profile.hasAvatar ? 96 : 48}
                    height={profile.hasAvatar ? 96 : 48}
                    alt={profile.hasAvatar ? `${profile.displayName} 的頭像` : '預設頭像'}
                  />
                </div>
                <input ref={fileInput} className="profile-file-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadAvatar} />
                <button className="profile-avatar-edit" type="button" aria-label="編輯頭像" title="編輯頭像" disabled={savingAvatar} onClick={() => fileInput.current?.click()}>
                  <Pencil size={18} aria-hidden="true" />
                  <span>編輯頭像</span>
                </button>
                {avatarMessage && <p className="profile-feedback" role="status">{avatarMessage}</p>}
              </div>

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
            </div>
          </section>

          <section className="panel profile-section profile-password-section" aria-labelledby="profile-password-title">
            <form className="form-panel" onSubmit={savePassword}>
              <h2 id="profile-password-title">修改密碼</h2>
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
          </section>
        </div>
      )}
      {avatarDraft && <dialog ref={avatarDialog} className="avatar-crop-dialog" aria-labelledby="avatar-crop-title" onCancel={closeAvatarDialog}>
        <div className="avatar-crop-header">
          <h2 id="avatar-crop-title">編輯頭像</h2>
          <button className="icon-control" type="button" aria-label="關閉頭像編輯" onClick={closeAvatarDialog}><X size={20} /></button>
        </div>
        <div className="avatar-crop-preview" onPointerDown={startAvatarDrag} onPointerMove={moveAvatarDrag} onPointerUp={endAvatarDrag} onPointerCancel={endAvatarDrag}>
          <img ref={avatarImage} src={avatarDraft.src} alt="頭像裁切預覽" style={{ width: avatarDraft.baseWidth, height: avatarDraft.baseHeight, transform: `translate(-50%, -50%) translate(${avatarDraft.x}px, ${avatarDraft.y}px) scale(${avatarDraft.zoom})` }} />
        </div>
        <label className="avatar-crop-zoom" htmlFor="avatar-crop-zoom">調整大小
          <input id="avatar-crop-zoom" type="range" min="1" max="3" step="0.01" value={avatarDraft.zoom} onChange={event => setAvatarDraft(current => current ? { ...current, zoom: Number(event.target.value), ...updateAvatarPosition(current.x, current.y, { ...current, zoom: Number(event.target.value) }) } : current)} />
        </label>
        <button className="primary-button avatar-crop-save" type="button" disabled={savingAvatar} onClick={saveAvatarCrop}>{savingAvatar ? '儲存中…' : '儲存'}</button>
      </dialog>}
    </div>
  );
}
