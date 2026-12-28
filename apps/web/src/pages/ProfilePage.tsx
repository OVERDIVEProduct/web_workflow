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
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';
import { AvatarUploadError, avatarErrorKey } from '../features/profile/avatarErrors';
import { avatarLimits } from '../../../../packages/shared/src/avatarLimits.js';

function passwordError(password: string, language: 'zh-TW' | 'en') {
  if (password.length < 8 || password.length > 32) return t(language, 'passwordLengthError');
  if (!/[A-Z]/.test(password)) return t(language, 'passwordUppercaseError');
  if (!/[a-z]/.test(password)) return t(language, 'passwordLowercaseError');
  if (!/[0-9]/.test(password)) return t(language, 'passwordNumberError');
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
  const { language } = usePreferences();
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
  const avatarSource = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const avatarDialog = useRef<HTMLDialogElement>(null);
  const avatarImage = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  useEffect(() => () => {
    if (avatarSource.current) URL.revokeObjectURL(avatarSource.current);
    avatarSource.current = null;
  }, []);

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
    if (savingProfile || savingAvatar) return;
    setSavingProfile(true);
    setProfileMessage('');
    try {
      const updated = await saveAccountProfile(displayName.trim());
      setProfile(updated);
      setDisplayName(updated.displayName);
      setProfileMessage(t(language, 'profileSaved'));
    } catch {
      setProfileMessage(t(language, 'profileSaveFailed'));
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
    const validationError = passwordError(newPassword, language);
    if (validationError) {
      setPasswordMessage(validationError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage(t(language, 'passwordMismatch'));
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
      setPasswordMessage(t(language, 'passwordUpdated'));
    } catch {
      setPasswordMessage(t(language, 'passwordUpdateFailed'));
    } finally {
      setSavingPassword(false);
    }
  }

  function closeAvatarDialog() {
    if (avatarSource.current) URL.revokeObjectURL(avatarSource.current);
    avatarSource.current = null;
    setAvatarDraft(null);
  }

  function prepareAvatarCrop(file: File) {
    closeAvatarDialog();
    const src = URL.createObjectURL(file);
    avatarSource.current = src;
    const image = new Image();
    image.onload = () => {
      if (avatarSource.current !== src) return;
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth > avatarLimits.width ||
          image.naturalHeight > avatarLimits.height || image.naturalWidth * image.naturalHeight > avatarLimits.pixels) {
        URL.revokeObjectURL(src);
        avatarSource.current = null;
        setAvatarMessage(t(language, 'avatarDimensionsExceeded'));
        return;
      }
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
      if (avatarSource.current !== src) return;
      URL.revokeObjectURL(src);
      avatarSource.current = null;
      setAvatarMessage(t(language, 'imageReadFailed'));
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
      if (!context) throw new AvatarUploadError('AVATAR_READ_FAILED');
      const scale = avatarOutputSize / avatarPreviewSize;
      const width = avatarDraft.baseWidth * avatarDraft.zoom * scale;
      const height = avatarDraft.baseHeight * avatarDraft.zoom * scale;
      context.drawImage(avatarImage.current, (avatarOutputSize - width) / 2 + avatarDraft.x * scale,
        (avatarOutputSize - height) / 2 + avatarDraft.y * scale, width, height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, avatarDraft.fileType, .92));
      if (!blob) throw new AvatarUploadError('AVATAR_READ_FAILED');
      const mime = blob.type;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw new AvatarUploadError('AVATAR_UNSUPPORTED_FORMAT');
      await uploadAccountAvatar(new File([blob], 'avatar.' + (mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'), { type: mime }));
      setProfile(current => current ? { ...current, hasAvatar: true } : current);
      setAvatarVersion(Date.now());
      setAvatarMessage(t(language, 'avatarUpdated'));
      closeAvatarDialog();
    } catch (error) {
      setAvatarMessage(t(language, avatarErrorKey(error)));
    } finally {
      setSavingAvatar(false);
    }
  }

  function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setAvatarMessage(t(language, 'chooseSupportedAvatarImage'));
      return;
    }
    if (file.size > avatarLimits.inputBytes) {
      setAvatarMessage(t(language, 'avatarTooLarge'));
      return;
    }
    setAvatarMessage('');
    prepareAvatarCrop(file);
  }

  return (
    <div className="page-container">
      <PageTitle
        title={t(language, 'accountInformation')}
        actions={!profile ? <div className="board-filters">
          <Link className="button-link" to={ROUTES.login}>{t(language, 'loginAccount')}</Link>
          <Link to={ROUTES.register}>{t(language, 'registerAccount')}</Link>
        </div> : undefined}
      />

      {loading ? <p className="notice" role="status">{t(language, 'loadingAccountInformation')}</p> : needsLogin || !profile ? (
        <div className="panel profile-login-prompt">
          <p>{t(language, 'signInOrRegisterToEditProfile')}</p>
          <Link className="button-link" to={ROUTES.login}>{t(language, 'goToSignIn')}</Link>
        </div>
      ) : (
        <div className="profile-sections">
          <section className="panel profile-section profile-account-section" aria-labelledby="profile-account-title">
            <h2 id="profile-account-title">{t(language, 'personalInformation')}</h2>
            <div className="profile-account-content">
              <div className="profile-photo-actions">
                <div className="profile-avatar">
                  <UserAvatar
                    kind="member" identity={profile.id}
                    src={profile.hasAvatar ? `${apiBaseUrl}/api/account/avatar?v=${avatarVersion}` : undefined}
                    crossOrigin="use-credentials"
                    width={profile.hasAvatar ? 96 : 48}
                    height={profile.hasAvatar ? 96 : 48}
                    alt={profile.hasAvatar ? t(language, 'avatarAlt', { name: profile.displayName }) : t(language, 'defaultAvatarAlt')}
                  />
                </div>
                <input ref={fileInput} className="profile-file-input" type="file" accept="image/png,image/jpeg,image/webp" disabled={savingAvatar || savingProfile} onChange={uploadAvatar} />
                <button className="profile-avatar-edit" type="button" aria-label={t(language, 'editAvatar')} title={t(language, 'editAvatar')} disabled={savingAvatar || savingProfile} onClick={() => fileInput.current?.click()}>
                  <Pencil size={18} aria-hidden="true" />
                  <span>{t(language, 'editAvatar')}</span>
                </button>
                {avatarMessage && <p className="profile-feedback" role="status">{avatarMessage}</p>}
              </div>

              <form className="form-panel" onSubmit={saveProfile}>
              <label htmlFor="profile-display-name">{t(language, 'displayName')}</label>
              <input className="field-control" id="profile-display-name" value={displayName} maxLength={40}
                onChange={event => setDisplayName(event.target.value)} required />
              <label htmlFor="profile-email">{t(language, 'registeredEmail')}</label>
              <input className="field-control" id="profile-email" value={profile.email} readOnly />
              {profileMessage && <p className="profile-feedback" role="status">{profileMessage}</p>}
              <button className="primary-button" type="submit" disabled={savingProfile || savingAvatar}>
                {savingProfile ? t(language, 'saving') : t(language, 'saveProfile')}
              </button>
              </form>
            </div>
          </section>

          <section className="panel profile-section profile-password-section" aria-labelledby="profile-password-title">
            <form className="form-panel" onSubmit={savePassword}>
              <h2 id="profile-password-title">{t(language, 'changePassword')}</h2>
              {profile.hasPassword ? <>
                <label htmlFor="profile-current-password">{t(language, 'currentPassword')}</label>
                <input className="field-control" id="profile-current-password" name="currentPassword" type="password" autoComplete="current-password" required />
              </> : <p className="notice">{t(language, 'googlePasswordNotice')}</p>}
              <label htmlFor="profile-new-password">{t(language, 'newPassword')}</label>
              <input className="field-control" id="profile-new-password" name="newPassword" type="password"
                autoComplete="new-password" minLength={8} maxLength={32} required />
              <label htmlFor="profile-confirm-password">{t(language, 'confirmNewPassword')}</label>
              <input className="field-control" id="profile-confirm-password" name="confirmPassword" type="password"
                autoComplete="new-password" minLength={8} maxLength={32} required />
              <small>{t(language, 'passwordRule')}</small>
              {passwordMessage && <p className="profile-feedback" role="status">{passwordMessage}</p>}
              <button className="primary-button" type="submit" disabled={savingPassword}>
                {savingPassword ? t(language, 'updating') : t(language, 'updatePassword')}
              </button>
            </form>
          </section>
        </div>
      )}
      {avatarDraft && <dialog ref={avatarDialog} className="avatar-crop-dialog" aria-labelledby="avatar-crop-title" onCancel={closeAvatarDialog}>
        <div className="avatar-crop-header">
          <h2 id="avatar-crop-title">{t(language, 'editAvatar')}</h2>
          <button className="icon-control" type="button" aria-label={t(language, 'closeAvatarEditor')} onClick={closeAvatarDialog}><X size={20} /></button>
        </div>
        <div className="avatar-crop-preview" onPointerDown={startAvatarDrag} onPointerMove={moveAvatarDrag} onPointerUp={endAvatarDrag} onPointerCancel={endAvatarDrag}>
          <img ref={avatarImage} src={avatarDraft.src} alt={t(language, 'avatarPreviewAlt')} style={{ width: avatarDraft.baseWidth, height: avatarDraft.baseHeight, transform: `translate(-50%, -50%) translate(${avatarDraft.x}px, ${avatarDraft.y}px) scale(${avatarDraft.zoom})` }} />
        </div>
        <label className="avatar-crop-zoom" htmlFor="avatar-crop-zoom">{t(language, 'avatarAdjustSize')}
          <input id="avatar-crop-zoom" type="range" min="1" max="3" step="0.01" value={avatarDraft.zoom} onChange={event => setAvatarDraft(current => current ? { ...current, zoom: Number(event.target.value), ...updateAvatarPosition(current.x, current.y, { ...current, zoom: Number(event.target.value) }) } : current)} />
        </label>
        {avatarMessage && <p className="profile-feedback" role="alert">{avatarMessage}</p>}
        <button className="primary-button avatar-crop-save" type="button" disabled={savingAvatar} onClick={saveAvatarCrop}>{savingAvatar ? t(language, 'saving') : t(language, 'save')}</button>
      </dialog>}
    </div>
  );
}
