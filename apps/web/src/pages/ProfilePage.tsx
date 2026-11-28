import { useEffect, useState } from 'react';
import PageTitle from '../components/ui/PageTitle';
import { fetchMemberProfile, saveMemberProfile } from '../features/profile/api/profileApi';

const memberIdKey = 'overdrive:member-id';
const localNameKey = 'overdrive:demo-name';

function getMemberId() {
  const existing = localStorage.getItem(memberIdKey);
  if (existing) return existing;
  const id = globalThis.crypto?.randomUUID?.() ?? `member-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  localStorage.setItem(memberIdKey, id);
  return id;
}

export default function ProfilePage() {
  const [memberId] = useState(getMemberId);
  const [name, setName] = useState(() => localStorage.getItem(localNameKey) ?? '示範使用者');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void fetchMemberProfile(memberId)
      .then(profile => {
        if (!active || !profile) return;
        setName(profile.displayName);
        localStorage.setItem(localNameKey, profile.displayName);
      })
      .catch(() => {
        if (active) setStatus('目前無法連線至會員資料 API，將保留本機資料。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [memberId]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const displayName = name.trim();
    if (!displayName) {
      setStatus('顯示名稱不可為空白。');
      return;
    }
    localStorage.setItem(localNameKey, displayName);
    setName(displayName);
    try {
      await saveMemberProfile({ id: memberId, displayName });
      setStatus('會員資料已寫入 MySQL。');
    } catch {
      setStatus('API 暫時無法連線，已保留在目前瀏覽器。');
    }
  }

  return <div className="page-container">
    <PageTitle title="使用者帳號資訊" subtitle="管理你的個人資料。" />
    <div className="panel profile-layout">
      <div className="profile-avatar"><img src="/images/navigation/user.svg" width={48} height={48} alt="預設頭像" /></div>
      <form className="form-panel" onSubmit={handleSubmit}>
        <label htmlFor="display-name">顯示名稱</label>
        <input className="field-control" id="display-name" required value={name} onChange={e => { setName(e.target.value); setStatus(''); }} maxLength={40} disabled={loading} />
        <button type="submit" className="primary-button" disabled={loading}>儲存</button>
        {status && <p role="status">{status}</p>}
        <p className="notice">Email、密碼及頭像設定尚未開放。</p>
        <small>測試識別碼：{memberId}</small>
      </form>
    </div>
  </div>;
}
