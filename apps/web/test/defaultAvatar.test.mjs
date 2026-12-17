import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { defaultAvatar, memberAvatars, guestAvatars, isDefaultAvatar, guestAvatarIdentity } from '../src/features/profile/defaultAvatar.ts';

test('stable identity assignment stays within its pool and uses every supplied image', () => {
  for (const [kind, pool] of [['member', memberAvatars], ['guest', guestAvatars]]) {
    const choices = new Set();
    for (let index = 0; index < 1000; index++) {
      const id = `identity-${index}`;
      const image = defaultAvatar(kind, id);
      assert.ok(pool.includes(image));
      assert.equal(image, defaultAvatar(kind, id));
      assert.equal(image, defaultAvatar(kind, `${kind === 'member' ? 'account' : 'guest'}:${id}`));
      choices.add(image);
    }
    assert.equal(choices.size, pool.length);
    for (const image of pool) assert.ok(existsSync(new URL(`../public${image}`, import.meta.url)));
  }
});

test('presence accepts only the six packaged avatar paths', () => {
  for (const path of [...memberAvatars, ...guestAvatars]) assert.ok(isDefaultAvatar(path));
  for (const path of [null, {}, 'https://example.com/avatar.svg', '/api/account/avatar', '/images/userimag/../other.svg', '/images/userimag/userimg-99.svg']) assert.equal(isDefaultAvatar(path), false);
});

test('guest identity persists and stays stable when storage is unavailable', () => {
  const values = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  const first = guestAvatarIdentity();
  assert.equal(first, guestAvatarIdentity());
  assert.equal(values.get('overdrive:comment-guest-id'), first);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('blocked'); } });
  assert.equal(guestAvatarIdentity(), guestAvatarIdentity());
  delete globalThis.localStorage;
});
