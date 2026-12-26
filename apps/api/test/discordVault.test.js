import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDiscordVault } from '../src/boardModules/discordVault.js';

const first = 'https://example.invalid/first';
const second = 'https://example.invalid/second';
const mira = { name: '米拉', userId: '18446744073709551615' };
const chen = { name: 'Chen', userId: '123456789012345678' };

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'overdrive-discord-vault-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { NODE_ENV: 'test', OVERDRIVE_DISCORD_DIR: dir };
  const pool = { query: async () => [[{ instance: 'vault', schemaName: 'isolated' }]] };
  const account = (id = 'alice') => createDiscordVault(pool, env).forAccount(id);
  return { dir, pool, account, owner: await account() };
}

test('legacy encrypted entries survive rename and URL replacement without changing connection ID or disclosing the URL', async t => {
  const { dir, account, owner } = await fixture(t);
  const [scope] = (await readdir(dir)).filter(name => name !== 'development.key');
  const old = { id: randomUUID(), name: 'Team', url: first };
  const file = createHash('sha256').update('team').digest('hex') + '.enc';
  const key = await readFile(join(dir, 'development.key'));
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(scope + file));
  const content = Buffer.concat([cipher.update(JSON.stringify(old)), cipher.final()]);
  await writeFile(join(dir, scope, file), Buffer.concat([iv, cipher.getAuthTag(), content]));

  const [entry] = await owner.list();
  assert.deepEqual(entry, { id: old.id, name: old.name, revision: entry.revision, members: [] });
  assert.ok(entry.revision);
  const renamed = await owner.update(entry.id, { revision: entry.revision, name: ' Bike ' });
  assert.equal(renamed.id, old.id);
  assert.equal(renamed.name, 'Bike');
  assert.equal(await owner.resolve(entry.id), first);
  const updated = await owner.update(entry.id, { revision: renamed.revision, name: 'Bike', url: second });
  assert.equal(updated.id, old.id);
  assert.ok(!JSON.stringify(updated).includes(second));
  assert.deepEqual(await (await account()).resolveDelivery(entry.id), { url: second, userIds: [] });
  assert.deepEqual(await readdir(join(dir, scope)), [file]);
  assert.ok(!(await readFile(join(dir, scope, file))).includes(second));
  await assert.rejects(owner.add('ＢＩＫＥ', first), { code: 'DISCORD_DUPLICATE' });
  const another = await owner.add('team', first);
  await assert.rejects(owner.update(another.id, { revision: another.revision, name: 'bike' }), { code: 'DISCORD_DUPLICATE' });
  assert.equal(await owner.resolve(another.id), first);
});

test('recipient selections are account- and connection-specific, and cannot silently transfer to another user', async t => {
  const { owner, account, dir } = await fixture(t);
  const { id, revision } = await owner.add('alerts', first);
  const one = await owner.editMember(id, { action: 'addMember', revision, ...chen });
  const two = await owner.editMember(id, { action: 'addMember', revision: one.revision, ...mira });
  const [a, b] = two.members;
  const [file] = (await readdir(dir, { recursive: true })).filter(f => f.endsWith('.enc'));
  const bytes = await readFile(join(dir, file));
  for (const secret of [first, mira.name, chen.name, mira.userId, chen.userId]) assert.ok(!bytes.includes(secret));
  assert.deepEqual(await (await account()).list(), [two]);
  assert.deepEqual(await owner.resolveDelivery(id, [b.id, a.id]), { url: first, userIds: [mira.userId, chen.userId] });
  await assert.rejects(owner.resolveDelivery(id, [b.id, b.id]), { code: 'DISCORD_INVALID_MEMBER' });
  await assert.rejects(owner.resolveDelivery(id, [mira.userId]), { code: 'DISCORD_INVALID_MEMBER' });
  const other = await owner.add('other', second);
  await assert.rejects(owner.resolveDelivery(other.id, [a.id]), { code: 'DISCORD_MEMBER_NOT_FOUND' });
  const bob = await account('bob');
  await assert.rejects(bob.resolveDelivery(id, [a.id]), { code: 'DISCORD_CONNECTION_NOT_FOUND' });
  await assert.rejects(bob.update(id, { revision: two.revision, name: 'spoof' }), { code: 'DISCORD_CONNECTION_NOT_FOUND' });

  const rename = await owner.editMember(id, { action: 'updateMember', revision: two.revision, memberId: a.id,
    name: '負責人', userId: a.userId });
  assert.equal(rename.members[0].id, a.id);
  const replace = await owner.editMember(id, { action: 'updateMember', revision: rename.revision, memberId: a.id,
    name: '負責人', userId: '123456789012345' });
  assert.notEqual(replace.members[0].id, a.id);
  await assert.rejects(owner.resolveDelivery(id, [b.id, a.id]), { code: 'DISCORD_MEMBER_NOT_FOUND' });
  const deleted = await owner.editMember(id, { action: 'deleteMember', revision: replace.revision, memberId: b.id });
  assert.deepEqual(deleted.members, [replace.members[0]]);
  await assert.rejects(owner.resolveDelivery(id, [b.id]), { code: 'DISCORD_MEMBER_NOT_FOUND' });
});

test('reject invalid, duplicate and excessive recipients without changing the stored revision', async t => {
  const { owner } = await fixture(t);
  let record = await owner.add('alerts', first);
  const add = fields => owner.editMember(record.id, { action: 'addMember', revision: record.revision, ...chen, ...fields });
  for (const userId of [null, 123456789012345, '12345678901234', '012345678901234', '18446744073709551616',
    '123456789012345678901', '<@123456789012345>', '12345678901234x']) {
    await assert.rejects(add({ userId }), { code: 'DISCORD_INVALID_MEMBER' });
  }
  for (const name of ['', '   ', 'A'.repeat(51), '@everyone', '＠here', '<@123>', 'X\nY', 'https://example.invalid']) {
    await assert.rejects(add({ name }), { code: 'DISCORD_INVALID_MEMBER' });
  }
  record = await add({});
  await assert.rejects(add({ name: ' ＣＨＥＮ ', userId: mira.userId }), { code: 'DISCORD_DUPLICATE_MEMBER' });
  await assert.rejects(add({ name: 'different' }), { code: 'DISCORD_DUPLICATE_MEMBER' });
  for (let i = 1; i < 20; i++) record = await add({ name: 'member ' + i, userId: String(100000000000000 + i) });
  await assert.rejects(add(mira), { code: 'DISCORD_MEMBER_LIMIT' });
  assert.deepEqual(await owner.list(), [record]);
});

test('two writers cannot overwrite another revision or remove a newly edited connection', async t => {
  const { owner, account } = await fixture(t);
  const peer = await account();
  const { id, revision } = await owner.add('alerts', first);
  const results = await Promise.allSettled([
    owner.update(id, { revision, name: 'updated', url: second }),
    peer.editMember(id, { revision, action: 'addMember', ...mira }),
  ]);
  const winner = results.find(r => r.status === 'fulfilled');
  assert.ok(winner);
  assert.equal(results.find(r => r.status === 'rejected')?.reason.code, 'DISCORD_CHANGED');
  await assert.rejects(owner.remove(id, revision), { code: 'DISCORD_CHANGED' });
  await assert.rejects(owner.update(id, { name: 'stale' }), { code: 'DISCORD_CHANGED' });
  assert.deepEqual(await peer.list(), [winner.value]);
  await peer.remove(id, winner.value.revision);
  assert.deepEqual(await owner.list(), []);
});

test('pooled account lock releases on stale edits, fails closed on timeout and never recycles an unreleased session', async t => {
  const { owner, pool } = await fixture(t);
  const calls = [];
  let acquired = 1, released = 1;
  pool.getConnection = async () => ({
    query: async (sql, [scope]) => {
      assert.match(scope, /^[0-9a-f]{64}$/);
      calls.push(sql.includes('GET_LOCK') ? 'lock' : 'unlock');
      return [[{ acquired, released }]];
    },
    release: () => calls.push('release'),
    destroy: () => calls.push('destroy'),
  });
  const { id, revision } = await owner.add('weekly', first);
  await assert.rejects(owner.update(id, { revision: 'stale', name: 'ignored' }), { code: 'DISCORD_CHANGED' });
  acquired = 0;
  await assert.rejects(owner.remove(id, revision), { code: 'DISCORD_UNAVAILABLE' });
  acquired = 1;
  released = null;
  await owner.remove(id, revision);
  assert.deepEqual(calls, ['lock', 'unlock', 'release', 'lock', 'unlock', 'release', 'lock', 'destroy', 'lock', 'unlock', 'destroy']);
});
