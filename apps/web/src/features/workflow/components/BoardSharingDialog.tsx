import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchBoardSharing, inviteBoardGuest, revokeBoardGuest, updateBoardGuest, updateBoardSharing, type BoardSharing, type BoardInviteDuration } from '../api/boardSharing';

import { accountChanged, getRegisteredAccountId } from '../../profile/api/registrationApi';
import { ROUTES } from '../../../app/routes';

type GuestPermission = '檢視者' | '編輯者';
export default function BoardSharingDialog({ boardId, boardName, onClose }: { boardId: string; boardName: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sharing, setSharing] = useState<BoardSharing | null>(null);
  const [mode, setMode] = useState<BoardSharing['accessMode']>('團隊成員皆可存取');
  const [allowed, setAllowed] = useState<string[]>([]);
  const [memberPermissions, setMemberPermissions] = useState<BoardSharing['memberPermissions']>([]);
  const [email, setEmail] = useState('');
  const [principal] = useState(getRegisteredAccountId);
  const [duration,setDuration]=useState<BoardInviteDuration>('24h');
  const [copyState, setCopyState] = useState<'copied' | 'manual'>();
  const boardUrl = new URL(ROUTES.workflow(boardId), window.location.origin).href;
  const [permission, setPermission] = useState<GuestPermission>('檢視者');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function reload() { const value = await fetchBoardSharing(boardId,principal??undefined); setSharing(value); setMode(value.accessMode); setAllowed(value.allowedMemberIds); setMemberPermissions(value.memberPermissions ?? []); }
  useEffect(() => { ref.current?.showModal(); void reload().catch(issue => setError(issue instanceof Error ? issue.message : '無法讀取分享設定。')); }, [boardId]);
  useEffect(()=>{const close=()=>{if(getRegisteredAccountId()!==principal)onClose();};window.addEventListener(accountChanged,close);window.addEventListener('storage',close);return()=>{window.removeEventListener(accountChanged,close);window.removeEventListener('storage',close);};},[principal,onClose]);
  async function run(task: () => Promise<unknown>, fallback: string) {
    setBusy(true); setError('');
    try { await task(); await reload(); }
    catch (issue) {
      if (issue instanceof Error && 'status' in issue && (issue.status === 401 || issue.status === 403)) setSharing(null);
      setError(issue instanceof Error ? issue.message : fallback);
    } finally { setBusy(false); }
  }
  function invite(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void run(async () => { await inviteBoardGuest(boardId, email, permission,duration,principal??''); setEmail(''); }, '邀請外部協作者失敗。'); }
  return <dialog ref={ref} className="board-dialog board-sharing-dialog" aria-labelledby="board-sharing-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="section-heading"><h2 id="board-sharing-title">分享</h2><button type="button" className="icon-control" aria-label="關閉" onClick={onClose}>×</button></div>
    <p style={{ overflowWrap: 'anywhere' }}>{boardName}</p>
    {sharing ? <>
      {sharing.teamId && <><fieldset className="sharing-access-options"><legend>存取模式</legend>
        <label><input type="radio" name="board-access-mode" checked={mode === '團隊成員皆可存取'} onChange={() => setMode('團隊成員皆可存取')} />團隊成員皆可存取</label>
        <label><input type="radio" name="board-access-mode" checked={mode === '僅限指定成員'} onChange={() => setMode('僅限指定成員')} />僅限指定成員存取</label>
      </fieldset>
      {sharing.members.length > 0 && <section className="sharing-members"><h3>團隊成員白板權限</h3><p className="notice">未指定時沿用團隊角色；個別設定可覆寫本白板權限。</p>
        {sharing.members.map(member => <label key={member.userId} className="sharing-member-row">
          {mode === '僅限指定成員' && <input type="checkbox" checked={allowed.includes(member.userId) || member.userId === sharing.creatorId} disabled={busy || member.userId === sharing.creatorId} onChange={() => setAllowed(current => current.includes(member.userId) ? current.filter(value => value !== member.userId) : [...current, member.userId])} />}
          <span>{member.email}{member.userId === sharing.creatorId ? '（白板建立者）' : ''}</span><small>{member.role}</small>
          <select aria-label={`${member.email}的白板權限`} disabled={busy || member.userId === sharing.creatorId || ['擁有者', '管理員'].includes(member.role)} value={memberPermissions.find(item => item.userId === member.userId)?.permission ?? '沿用團隊角色'} onChange={event => setMemberPermissions(current => [...current.filter(item => item.userId !== member.userId), ...(event.target.value === '沿用團隊角色' ? [] : [{ userId: member.userId, email: member.email, permission: event.target.value as GuestPermission }])])}><option value="沿用團隊角色">沿用團隊角色</option><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select>
        </label>)}
        <p className="notice">建立者、團隊擁有者與管理員保有管理權限。</p>
      </section>}
      {sharing.staleRules.filter(r=>allowed.includes(r.userId)||memberPermissions.some(p=>p.userId===r.userId)).map(r=><p key={r.userId} className="notice">{r.email} 的舊成員規則需先處理。<button type="button" className="team-secondary" disabled={busy} onClick={()=>{setAllowed(v=>v.filter(id=>id!==r.userId));setMemberPermissions(v=>v.filter(p=>p.userId!==r.userId));}}>移除舊規則</button></p>)}
      <button type="button" className="primary-button" disabled={busy} onClick={() => void run(() => updateBoardSharing(boardId, { accessMode: mode, allowedMemberIds: allowed, memberPermissions },principal??''), '儲存存取設定失敗。')}>儲存存取設定</button></>}
      <section className="sharing-guests"><h3>正式會員分享</h3>
        <form onSubmit={invite}><label>Email<input className="field-control" type="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="name@example.com" /></label>
          <label>白板權限<select className="field-control" value={permission} onChange={event => setPermission(event.target.value as GuestPermission)}><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select></label><label>邀請期限<select className="field-control" value={duration} onChange={e=>setDuration(e.target.value as BoardInviteDuration)}><option value="24h">24 小時（預設）</option><option value="3d">3 天</option><option value="7d">7 天</option><option value="30d">30 天</option><option value="forever">永久有效</option></select></label><button className="team-secondary" disabled={busy}>邀請正式會員</button>
        </form><p className="notice">邀請期限只限制接受時間；接受後持續有效。分享不會加入團隊或專案，也不授予分享管理權。</p>
        {(['待接受', '已接受'] as const).map(status => {
          const guests = sharing.guests.filter(guest => guest.status === status);
          return <section key={status}>
            <h4>{status === '待接受' ? '待接受的邀請' : '已授權的成員'}</h4>
            {guests.length ? <ul>{guests.map(guest => <li key={guest.id}><span><strong>{guest.email}</strong><small>{status==='已接受'?'持續授權':guest.expiresAt?'到期 '+new Date(guest.expiresAt).toLocaleString('zh-TW'):'永久邀請'}</small></span>
          <select aria-label={`${guest.email}的白板權限`} value={guest.permission} disabled={busy || guest.status === '已撤銷'} onChange={event => void run(() => updateBoardGuest(boardId, guest.id, event.target.value as GuestPermission,principal??''), '修改外部協作者權限失敗。')}><option value="檢視者">檢視者</option><option value="編輯者">編輯者</option></select>
          <button type="button" className="team-danger" disabled={busy} onClick={() => void run(() => revokeBoardGuest(boardId, guest.id,principal??''), '撤銷分享權限失敗。')}>{status === '待接受' ? '撤銷邀請' : '移除權限'}</button></li>)}</ul> : <p className="notice">目前沒有{status === '待接受' ? '待接受的邀請' : '已授權的成員'}。</p>}
          </section>;
        })}
      </section>
      <button type="button" className="team-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(boardUrl);setCopyState('copied');}catch{setCopyState('manual');}}}>複製白板連結</button>
      {copyState === 'copied' && <p role="status">連結已複製，僅有白板權限的會員可開啟。</p>}
      {copyState === 'manual' && <label>白板連結<input className="field-control" value={boardUrl} readOnly onFocus={event => event.currentTarget.select()} /></label>}
    </> : !error && <p className="notice">正在載入分享設定…</p>}
    {error && <p className="notice" role="alert">{error}</p>}
  </dialog>;
}
