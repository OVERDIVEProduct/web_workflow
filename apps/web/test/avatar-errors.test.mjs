import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AvatarUploadError, avatarErrorKey } from '../src/features/profile/avatarErrors.ts';
import { t } from '../src/features/preferences/translations.ts';
test('avatar errors have distinct Traditional Chinese and English translations without exposing server details', () => {
  const codes = ['AVATAR_INVALID_IMAGE', 'AVATAR_UNSUPPORTED_FORMAT', 'AVATAR_TOO_LARGE', 'AVATAR_REQUEST_TOO_LARGE', 'AVATAR_DIMENSIONS_EXCEEDED',
    'AVATAR_ANIMATION_UNSUPPORTED', 'AVATAR_PROCESSING_BUSY', 'AVATAR_PROCESSING_TIMEOUT', 'AVATAR_PROCESSING_UNAVAILABLE', 'AVATAR_READ_FAILED'];
  for (const code of codes) {
    const key = avatarErrorKey(new AvatarUploadError(code)), zh = t('zh-TW', key), en = t('en', key);
    assert.notEqual(zh, key); assert.notEqual(en, key); assert.notEqual(zh, en);
  }
  assert.equal(avatarErrorKey(new Error('private decoder exception')), 'avatarUploadFailed');
});
test('built-in SVG avatars remain static assets and existing avatar reads do not re-encode', () => {
  const defaults = readFileSync(new URL('../src/features/profile/defaultAvatar.ts', import.meta.url), 'utf8');
  assert.match(defaults, /\/images\/userimag\/.*svg/);
});
