import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchBoardSharing, inviteBoardGuest, revokeBoardGuest, updateBoardGuest, updateBoardSharing, type BoardSharing } from '../api/boardSharing';

type GuestPermission = '檢視者' | '編輯者';
export default function BoardSharingDialog({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sharing, setSharing] = useState<BoardSharing | null>(null);
  const [mode, setMode] = useState<BoardSharing['accessMode']>('團隊成員皆可存取');
  const [allowed, setAllowed] = useState<string[]>([]);
  const [memberPermissions, setMemberPermissions] = useState<BoardSharing['memberPermissions']>([]);
  const [email, setEmail] = useState('');
  const [permission, setPermission] = useState<GuestPermission>('檢視者');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function reload() { const value = await fetchBoardSharing(boardId); setSharing(value); setMode(value.accessMode); setAllowed(value.allowedMembers); setMemberPermissions(value.memberPermissions ?? []); }
  useEffect(() => { ref.current?.showModal(); void reload().catch(issue => setError(issue instanceof Error ? issue.message : '無法讀取分享設定。')); }, [boardId]);
  async function run(task: () => Promise<unknown>, fallback: string) { setBusy(true); setError(''); try { await task(); await reload(); } catch (issue) { setError(issue instanceof Error ? issue.message : fallback); } finally { setBusy(false); } }
  function invite(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void run(async () => { await inviteBoardGuest(boardId, email, permission); setEmail(''); }, '邀請外部協作者失敗。'); }
  return <dialog ref={ref} className="board-dialog board-sharing-dialog" aria-labelledby="board-sharing-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="section-heading"><h2 id="board-sharing-title">白板分享設定</h2><button type="button" className="icon-control" aria-label="關閉" onClick={onClose}>×</button></div>
    {sharing ? <>
      <fieldset className="sharing-access-options"><legend>存取模式</legend>
        <label><input type="radio" name="board-access-mode" checked={mode === '團隊成員皆可存取'} onChange={() => setMode('團隊成員皆可存取')} />團隊成員皆可存取</label>
        <label><input type="radio" name="board-access-mode" checked={mode === '僅限指定成員'} onChange={() => setMode('僅限指定成員')} />僅限指定成員存取</label>
      </fieldset>
      {sharing.members.length > 0 && <section className="sharing-members"><h3>團隊成員白板權限</h3><p className="notice">未指定時沿用團隊角色；個別設定可覆寫本白板權限。</p>
        {sharing.members.map(member => <label key={member.email} className="sharing-member-row">
          {mode === '僅限指定成員' && <input type="checkbox" checked={allowed.includes(member.email) || member.email === sharing.createdByEmail} disabled={busy || member.email === sharing.createdByEmail} onChange={() => setAllowed(current => current.includes(member.email) ? current.filter(value => value !== member.email) : [...current, member.email])} />}
          <span>{member.email}{member.email === sharing.createdByEmail ? '（白板建立者）' : ''}</span><small>{member.role}</small>
          <select aria-label={`${member.email}的白板權限`} disabled={busy || member.email === sharing.createdByEmail || ['擁有者', '管理員'].includes(member.role)} value={memberPermissions.find(item => item.email === member.email)?.permission ?? '沿用團隊角色'} onChange={event => setMemberPermissions(current => [...current.filter(item => item.email !== member.email), ...(event.target.value === '沿用團隊角色' ? [] : [{ email: member.email, permission: event.target.value as GuestPermission }])])}><option value="沿用團隊角色">沿用團隊角色</option><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select>
        </label>)}
        <p className="notice">建立者、團隊擁有者與管理員保有管理權限。</p>
      </section>}
      <button type="button" className="primary-button" disabled={busy} onClick={() => void run(() => updateBoardSharing(boardId, { accessMode: mode, allowedMembers: allowed, memberPermissions }), '儲存存取設定失敗。')}>儲存存取設定</button>
      {sharing.members.length > 0 && <section className="sharing-guests"><h3>外部協作者</h3>
        <form onSubmit={invite}><label>Email<input className="field-control" type="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="name@example.com" /></label>
          <label>白板權限<select className="field-control" value={permission} onChange={event => setPermission(event.target.value as GuestPermission)}><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select></label><button className="team-secondary" disabled={busy}>邀請外部協作者</button>
        </form><p className="notice">邀請 24 小時內有效。外部協作者不能管理團隊或分享設定。</p>
        <ul>{sharing.guests.map(guest => <li key={guest.id}><span><strong>{guest.email}</strong><small>{guest.status} · 到期 {new Date(guest.expiresAt).toLocaleString('zh-TW')}</small></span>
          <select aria-label={`${guest.email}的白板權限`} value={guest.permission} disabled={busy || guest.status === '已撤銷'} onChange={event => void run(() => updateBoardGuest(boardId, guest.email, event.target.value as GuestPermission), '修改外部協作者權限失敗。')}><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select>
          <button type="button" className="team-danger" disabled={busy || guest.status === '已撤銷'} onClick={() => void run(() => revokeBoardGuest(boardId, guest.email), '撤銷外部協作者失敗。')}>撤銷／移除</button></li>)}</ul>
      </section>}
    </> : <p className="notice">正在載入分享設定…</p>}
    {error && <p className="notice" role="alert">{error}</p>}
  </dialog>;
}
