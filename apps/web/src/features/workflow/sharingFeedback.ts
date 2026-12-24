import type { UserPreferences } from '../preferences/preferences';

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
  remove: ['已移除直接授權', '移除直接授權失敗', 'Direct access removed', 'Could not remove direct access'],
  save: ['已儲存變更', '儲存變更失敗', 'Changes saved', 'Could not save changes'],
} as const;

export type SharingAction = keyof typeof messages;

export function sharingSuccess(action: SharingAction, language: Language) {
  return messages[action][language === 'en' ? 2 : 0];
}

export function sharingFailure(action: SharingAction, issue: unknown, language: Language) {
  const en = language === 'en';
  const prefix = messages[action][en ? 3 : 1];
  const status = (issue as { status?: number } | null)?.status;
  let detail: string;
  if (status === 401) {
    detail = en ? 'Please sign in again.' : '登入已過期，請重新登入。';
  } else if (status && status >= 500) {
    detail = en ? 'Refresh and check the result before trying again.' : '服務暫時異常，請先重新整理並確認結果再重試。';
  } else if (issue instanceof Error && !(issue instanceof TypeError) && issue.name === 'Error' && issue.message) {
    detail = issue.message;
  } else {
    detail = en ? 'Check your connection and refresh before retrying.' : '請檢查網路連線，重新整理並確認結果後再重試。';
  }
  return prefix + (en ? '. ' : '。') + detail;
}
