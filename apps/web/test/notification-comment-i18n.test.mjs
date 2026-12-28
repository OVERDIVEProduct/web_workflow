import assert from 'node:assert/strict';
import { test } from 'node:test';
import { t, translations } from '../src/features/preferences/translations.ts';
import { defaultPreferences } from '../src/features/preferences/preferences.ts';
import { noticeDestination, noticeLabels } from '../src/components/layout/noticePresentation.ts';

test('notification event translations exist in both languages and retain actor text', () => {
  const keys = ['noticeBoardInvited', 'noticeTeamInvited', 'noticeProjectInvited',
    'noticeBoardAccepted', 'noticeTeamAccepted', 'noticeProjectAccepted',
    'noticeBoardRejected', 'noticeTeamRejected', 'noticeProjectRejected',
    'noticeBoardRevoked', 'noticeTeamRevoked', 'noticeProjectRevoked',
    'noticeBoardExpired', 'noticeTeamExpired', 'noticeProjectExpired',
    'noticePermissionEditor', 'noticePermissionViewer',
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

test('project notification labels and destinations retain a safe invitation entry point', () => {
  for (const kind of ['project.invited', 'project.accepted', 'project.rejected', 'project.revoked', 'project.expired']) {
    assert.ok(noticeLabels[kind], kind);
  }
  assert.equal(noticeDestination('project.invited', 'project-1'), '/teams');
  assert.equal(noticeDestination('project.revoked', 'project-1'), '/teams');
  assert.equal(noticeDestination('project.expired', 'project-1'), '/teams');
  assert.equal(noticeDestination('project.accepted', 'project-1'), '/projects/project-1/members');
  assert.equal(noticeDestination('project.rejected', 'project-1'), '/projects/project-1/members');
  assert.equal(noticeDestination('board.invited', 'board-1'), '/workflows');
});

test('comment labels and counts follow the selected language, with Traditional Chinese as default', () => {
  assert.equal(defaultPreferences.language, 'zh-TW');
  assert.equal(t('en', 'commentRepliesOne', { count: 1 }), '1 reply');
  assert.equal(t('en', 'commentReplies', { count: 2 }), '2 replies');
  assert.equal(t('zh-TW', 'commentReplies', { count: 2 }), '2 則回覆');
  assert.equal(t('en', 'commentToday', { time: '9:00 AM' }), 'Today 9:00 AM');
  assert.equal(t('zh-TW', 'commentYesterday', { time: '09:00' }), '昨天 09:00');
});
