import type { UserPreferences } from '../preferences/preferences';
import { t, type TranslationKey } from '../preferences/translations.ts';
import type { BoardSharing } from './api/boardSharing';
import { requestFailureKey } from '../errors/requestFailure.ts';

type Language = UserPreferences['language'];

const messages = {
  invite: ['已發送邀請', '發送邀請失敗', 'Invitation sent', 'Could not send the invitation'],
  accept: ['已接受邀請', '接受邀請失敗', 'Invitation accepted', 'Could not accept the invitation'],
  decline: ['已拒絕邀請', '拒絕邀請失敗', 'Invitation declined', 'Could not decline the invitation'],
  revoke: ['已撤銷邀請', '撤銷邀請失敗', 'Invitation revoked', 'Could not revoke the invitation'],
  approve: ['已核准存取申請', '核准存取申請失敗', 'Request approved', 'Could not approve the request'],
  reject: ['已拒絕存取申請', '拒絕存取申請失敗', 'Request rejected', 'Could not reject the request'],
  request: ['已送出申請', '送出申請失敗', 'Request sent', 'Could not send the request'],
  cancel: ['已取消申請', '取消申請失敗', 'Request cancelled', 'Could not cancel the request'],
  update: ['已更新權限', '更新權限失敗', 'Permissions updated', 'Could not update permissions'],
  remove: [t('zh-TW', 'boardMemberRemoved'), t('zh-TW', 'boardMemberRemoveFailed'),
    t('en', 'boardMemberRemoved'), t('en', 'boardMemberRemoveFailed')],
  save: ['已儲存變更', '儲存變更失敗', 'Changes saved', 'Could not save changes'],
} as const;

export type SharingAction = keyof typeof messages;

export function sharingSuccess(action: SharingAction, language: Language) {
  return messages[action][language === 'en' ? 2 : 0];
}

// Only block recipients already known to be ineligible. The server checks again.
export function boardRecipientIssue(
  email: string, ownEmail: string | undefined, sharing: Pick<BoardSharing, 'members' | 'guests' | 'accountId' | 'memberPermissions'>,
): TranslationKey | undefined {
  if (email === ownEmail?.trim().toLowerCase()) return 'boardInviteSelf';
  const member = sharing.members.find(m => m.email.toLowerCase() === email);
  if (member) {
    if (member.userId === sharing.accountId) return 'boardInviteSelf';
    if (sharing.memberPermissions.some(rule => rule.userId === member.userId && rule.permission === 'blocked'))
      return 'boardInviteRestoreMember';
    if (member.source === 'personal') return 'boardInviteHasAccess';
    return member.teamMember === false ? 'boardInviteProjectMember' : 'boardInviteTeamMember';
  }
  for (const guest of sharing.guests) {
    if (guest.email.toLowerCase() !== email) continue;
    if (guest.status === '已接受') return 'boardInviteHasAccess';
    if (guest.status === '待接受' && (!guest.expiresAt || Date.parse(guest.expiresAt) > Date.now()))
      return 'boardInvitePending';
  }
}

const boardInviteErrors = new Map<string, TranslationKey>([
  ['不能邀請自己。', 'boardInviteSelf'],
  ['此會員已是團隊成員，請至成員名單設定權限。', 'boardInviteTeamMember'],
  ['此會員已有專案權限，請在白板成員清單設定。', 'boardInviteProjectMember'],
  ['請先恢復此會員的專案權限。', 'boardInviteRestoreProject'],
  ['此會員已有白板存取權限。', 'boardInviteHasAccess'],
  ['已發送邀請，正在等待對方接受。', 'boardInvitePending'],
  ['此 Email 尚未註冊，請對方先完成註冊。', 'memberEmailUnregistered'],
  ['請輸入有效的 Email。', 'validEmailRequired'],
  ['只有白板擁有者與內部編輯者可管理分享。', 'boardSharingDenied'],
  ['會員工作階段已變更，請重新整理。', 'accountSessionChanged'],
]);

export function boardInviteFailure(issue: unknown, language: Language) {
  const status = (issue as { status?: number } | null)?.status;
  if (status === 401 || (status && status >= 500)) return sharingFailure('invite', issue, language);
  const key = issue instanceof Error && boardInviteErrors.get(issue.message);
  if (key) return sharingFailure('invite', new Error(t(language, key)), language);
  const knownStatus = status && ([403,404,409,410,429].includes(status) || status >= 500);
  return sharingFailure('invite', knownStatus ? issue : undefined, language);
}

export function sharingFailure(action: SharingAction, issue: unknown, language: Language) {
  const en = language === 'en';
  const prefix = messages[action][en ? 3 : 1];
  const status = (issue as { status?: number } | null)?.status;
  let detail: string;
  if (status && ([401,403,404,409,410,429].includes(status) || status >= 500)) {
    detail = t(language, requestFailureKey(issue, ['accept','decline','revoke'].includes(action)));
    const deadline = (issue as {retryAt?:number}).retryAt;
    if (deadline && deadline > Date.now()) detail += ' ' + t(language, 'requestRetryAfter', { seconds: Math.ceil((deadline - Date.now()) / 1000) });
  } else if (issue instanceof Error && !(issue instanceof TypeError) && issue.name === 'Error' && issue.message) {
    const restriction = [
      'boardSelfPermissionLocked', 'boardOwnerPermissionLocked', 'boardMemberSelectionRequired',
      'boardRequestRestoreProject', 'boardReviewRestoreProject',
    ] as const;
    const key = restriction.find(k => issue.message === t('zh-TW', k));
    detail = key ? t(language, key) : issue.message;
  } else {
    detail = en ? 'Check your connection and refresh before retrying.' : '請檢查網路連線，重新整理並確認結果後再重試。';
  }
  return prefix + (en ? '. ' : '。') + detail;
}
