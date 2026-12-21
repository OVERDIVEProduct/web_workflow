import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchBoardSharing, inviteBoardGuest, revokeBoardGuest, updateBoardGuest, updateBoardSharing, type BoardSharing, type BoardInviteDuration } from '../api/boardSharing';

import { accountChanged, getRegisteredAccountId } from '../../profile/api/registrationApi';
import { ROUTES } from '../../../app/routes';
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';

type GuestPermission = '檢視者' | '編輯者';
export default function BoardSharingDialog({ boardId, boardName, onClose }: { boardId: string; boardName: string; onClose: () => void }) {
  const { language } = usePreferences();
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
  useEffect(() => { ref.current?.showModal(); void reload().catch(issue => setError(issue instanceof Error ? issue.message : t(language, 'shareSettingsLoadFailed'))); }, [boardId]);
  useEffect(()=>{const close=()=>{if(getRegisteredAccountId()!==principal)onClose();};window.addEventListener(accountChanged,close);window.addEventListener('storage',close);return()=>{window.removeEventListener(accountChanged,close);window.removeEventListener('storage',close);};},[principal,onClose]);
  async function run(task: () => Promise<unknown>, fallback: string) {
    setBusy(true); setError('');
    try { await task(); await reload(); }
    catch (issue) {
      if (issue instanceof Error && 'status' in issue && (issue.status === 401 || issue.status === 403)) setSharing(null);
      setError(issue instanceof Error ? issue.message : fallback);
    } finally { setBusy(false); }
  }
  function invite(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void run(async () => { await inviteBoardGuest(boardId, email, permission,duration,principal??''); setEmail(''); }, t(language, 'inviteExternalCollaboratorFailed')); }
  return <dialog ref={ref} className="board-dialog board-sharing-dialog" aria-labelledby="board-sharing-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="section-heading"><h2 id="board-sharing-title">{t(language, 'share')}</h2><button type="button" className="icon-control" aria-label={t(language, 'close')} onClick={onClose}>×</button></div>
    <p style={{ overflowWrap: 'anywhere' }}>{boardName}</p>
    {sharing ? <>
      {sharing.teamId && <><fieldset className="sharing-access-options"><legend>{t(language, 'accessMode')}</legend>
        <label><input type="radio" name="board-access-mode" checked={mode === '團隊成員皆可存取'} onChange={() => setMode('團隊成員皆可存取')} />{t(language, 'allTeamMembersAccess')}</label>
        <label><input type="radio" name="board-access-mode" checked={mode === '僅限指定成員'} onChange={() => setMode('僅限指定成員')} />{t(language, 'specifiedMembersOnly')}</label>
      </fieldset>
      {sharing.members.length > 0 && <section className="sharing-members"><h3>{t(language, 'teamMemberBoardPermissions')}</h3><p className="notice">{t(language, 'teamPermissionInheritanceNotice')}</p>
        {sharing.members.map(member => <label key={member.userId} className="sharing-member-row">
          {mode === '僅限指定成員' && <input type="checkbox" checked={allowed.includes(member.userId) || member.userId === sharing.creatorId} disabled={busy || member.userId === sharing.creatorId} onChange={() => setAllowed(current => current.includes(member.userId) ? current.filter(value => value !== member.userId) : [...current, member.userId])} />}
          <span>{member.email}{member.userId === sharing.creatorId ? `（${t(language, 'boardCreator')}）` : ''}</span><small>{t(language, member.role === '擁有者' ? 'roleOwner' : member.role === '管理員' ? 'roleAdmin' : member.role === '編輯者' ? 'roleEditor' : 'roleViewer')}</small>
          <select aria-label={t(language, 'boardPermissionForEmail', { email: member.email })} disabled={busy || member.userId === sharing.creatorId || ['擁有者', '管理員'].includes(member.role)} value={memberPermissions.find(item => item.userId === member.userId)?.permission ?? '沿用團隊角色'} onChange={event => setMemberPermissions(current => [...current.filter(item => item.userId !== member.userId), ...(event.target.value === '沿用團隊角色' ? [] : [{ userId: member.userId, email: member.email, permission: event.target.value as GuestPermission }])])}><option value="沿用團隊角色">{t(language, 'inheritTeamRole')}</option><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select>
        </label>)}
        <p className="notice">{t(language, 'boardManagerRolesNotice')}</p>
      </section>}
      {sharing.staleRules.filter(r=>allowed.includes(r.userId)||memberPermissions.some(p=>p.userId===r.userId)).map(r=><p key={r.userId} className="notice">{t(language, 'staleMemberRuleNeedsAction', { email: r.email })}<button type="button" className="team-secondary" disabled={busy} onClick={()=>{setAllowed(v=>v.filter(id=>id!==r.userId));setMemberPermissions(v=>v.filter(p=>p.userId!==r.userId));}}>{t(language, 'removeStaleRule')}</button></p>)}
      <button type="button" className="primary-button" disabled={busy} onClick={() => void run(() => updateBoardSharing(boardId, { accessMode: mode, allowedMemberIds: allowed, memberPermissions },principal??''), t(language, 'saveAccessSettingsFailed'))}>{t(language, 'saveAccessSettings')}</button></>}
      <section className="sharing-guests"><h3>{t(language, 'memberSharing')}</h3>
        <form onSubmit={invite}><label>Email<input className="field-control" type="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="name@example.com" /></label>
          <label>{t(language, 'boardPermission')}<select className="field-control" value={permission} onChange={event => setPermission(event.target.value as GuestPermission)}><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select></label><label>{t(language, 'invitationDuration')}<select className="field-control" value={duration} onChange={e=>setDuration(e.target.value as BoardInviteDuration)}><option value="24h">{t(language, 'duration24hDefault')}</option><option value="3d">{t(language, 'duration3d')}</option><option value="7d">{t(language, 'duration7d')}</option><option value="30d">{t(language, 'duration30d')}</option><option value="forever">{t(language, 'neverExpires')}</option></select></label><button className="team-secondary" disabled={busy}>{t(language, 'inviteMember')}</button>
        </form><p className="notice">{t(language, 'boardInviteDurationNotice')}</p>
        {(['待接受', '已接受'] as const).map(status => {
          const guests = sharing.guests.filter(guest => guest.status === status);
          return <section key={status}>
            <h4>{status === '待接受' ? t(language, 'pendingInvitations') : t(language, 'authorizedMembers')}</h4>
            {guests.length ? <ul>{guests.map(guest => <li key={guest.id}><span><strong>{guest.email}</strong><small>{status==='已接受'?t(language, 'authorizationOngoing'):guest.expiresAt?`${t(language, 'expiresAt')} ${new Date(guest.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW')}`:t(language, 'permanentInvitation')}</small></span>
          <select aria-label={t(language, 'boardPermissionForEmail', { email: guest.email })} value={guest.permission} disabled={busy || guest.status === '已撤銷'} onChange={event => void run(() => updateBoardGuest(boardId, guest.id, event.target.value as GuestPermission,principal??''), t(language, 'updateGuestPermissionFailed'))}><option value="檢視者">{t(language, 'roleViewer')}</option><option value="編輯者">{t(language, 'roleEditor')}</option></select>
          <button type="button" className="team-danger" disabled={busy} onClick={() => void run(() => revokeBoardGuest(boardId, guest.id,principal??''), t(language, 'revokeSharePermissionFailed'))}>{status === '待接受' ? t(language, 'revokeInvitation') : t(language, 'removePermission')}</button></li>)}</ul> : <p className="notice">{t(language, status === '待接受' ? 'noPendingInvitations' : 'noAuthorizedMembers')}</p>}
          </section>;
        })}
      </section>
      <button type="button" className="team-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(boardUrl);setCopyState('copied');}catch{setCopyState('manual');}}}>{t(language, 'copyBoardLink')}</button>
      {copyState === 'copied' && <p role="status">{t(language, 'boardLinkCopiedNotice')}</p>}
      {copyState === 'manual' && <label>{t(language, 'boardLink')}<input className="field-control" value={boardUrl} readOnly onFocus={event => event.currentTarget.select()} /></label>}
    </> : !error && <p className="notice">{t(language, 'loadingShareSettings')}</p>}
    {error && <p className="notice" role="alert">{error}</p>}
  </dialog>;
}
