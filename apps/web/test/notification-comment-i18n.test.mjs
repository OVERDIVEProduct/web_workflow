import assert from 'node:assert/strict';
import { test } from 'node:test';
import { t, translations } from '../src/features/preferences/translations.ts';
import { defaultPreferences } from '../src/features/preferences/preferences.ts';

test('notification event translations exist in both languages and retain actor text', () => {
  const keys = ['noticeBoardInvited', 'noticeTeamInvited', 'noticeBoardAccepted', 'noticeTeamAccepted',
    'noticeBoardRejected', 'noticeTeamRejected', 'noticeBoardRevoked', 'noticeTeamRevoked',
    'noticeBoardExpired', 'noticeTeamExpired', 'noticePermissionEditor', 'noticePermissionViewer',
    'noticePermissionRemoved', 'noticeRequestCreated', 'noticeRequestApproved', 'noticeRequestRejected',
    'noticeCommentCreated', 'noticeCommentReply', 'noticeCommentResolved', 'noticeCommentReopened'];
  for (const key of keys) {
    assert.ok(translations['zh-TW'][key], key);
    assert.ok(translations.en[key], key);
    assert.doesNotMatch(t('en', key, { actor: '小明' }).replace('小明', ''), /[\u3400-\u9fff]/u, key);
  }
  assert.equal(t('en', 'noticeCommentReply', { actor: '小明' }), '小明 replied to a comment');
  assert.equal(t('zh-TW', 'noticeCommentReply', { actor: '小明' }), '小明 回覆了留言');
});

test('comment labels and counts follow the selected language, with Traditional Chinese as default', () => {
  assert.equal(defaultPreferences.language, 'zh-TW');
  assert.equal(t('en', 'commentRepliesOne', { count: 1 }), '1 reply');
  assert.equal(t('en', 'commentReplies', { count: 2 }), '2 replies');
  assert.equal(t('zh-TW', 'commentReplies', { count: 2 }), '2 則回覆');
  assert.equal(t('en', 'commentToday', { time: '9:00 AM' }), 'Today 9:00 AM');
  assert.equal(t('zh-TW', 'commentYesterday', { time: '09:00' }), '昨天 09:00');
});
