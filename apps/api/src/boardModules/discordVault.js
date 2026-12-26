import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, link, unlink, readdir, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { MAX_DISCORD_MEMBERS, validDiscordMemberIds } from '../../../../packages/shared/src/discordMessage.js';
import { withLock } from '../diagnostics/storage.js';

export class DiscordError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

const hash = value => createHash('sha256').update(value).digest('hex');

// Publish a complete file. A rename replaces a saved connection atomically;
// exclusive creation protects a newly generated key from competing processes.
async function publish(directory, file, data, replace = false) {
  const temp = join(directory, randomUUID() + '.tmp');
  await writeFile(temp, data, { flag: 'wx', mode: 0o600 });
  if (replace) {
    try { return await rename(temp, file); }
    catch (error) { await unlink(temp); throw error; }
  }
  try { await link(temp, file); }
  finally { await unlink(temp); }
}

async function vaultKey(root, env) {
  const hex = env.OVERDRIVE_DISCORD_KEY;
  if (hex !== undefined) {
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new DiscordError('DISCORD_UNAVAILABLE', 503);
    return Buffer.from(hex, 'hex');
  }
  // The development key belongs to this OS user. Production must supply a separate secret.
  if (env.NODE_ENV === 'production') throw new DiscordError('DISCORD_UNAVAILABLE', 503);
  const path = join(root, 'development.key');
  try { return await readFile(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await publish(root, path, randomBytes(32)); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return readFile(path);
}

function seal(key, label, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(label));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function unseal(key, label, bytes) {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(label));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
}

// Multiple execution services share the same MySQL instance and encrypted
// directory. Serialize only the short read/check/write section per account.
async function withAccountLock(pool, scope, dir, work) {
  if (!pool.getConnection) return withLock(dir, work); // single-host adapters
  const db = await pool.getConnection();
  let acquired = false;
  try {
    const [[row]] = await db.query('SELECT GET_LOCK(?, 2) AS acquired', [scope]);
    if (row.acquired !== 1) throw new DiscordError('DISCORD_UNAVAILABLE', 503);
    acquired = true;
    return await work();
  } finally {
    if (!acquired) db.destroy();
    else {
      try {
        const [[row]] = await db.query('SELECT RELEASE_LOCK(?) AS released', [scope]);
        if (row.released === 1) db.release();
        else db.destroy();
      } catch { db.destroy(); }
    }
  }
}

const normalized = name => name.normalize('NFKC').trim().toLowerCase();
const metadata = ({ id, name, revision, members }) => ({ id, name, revision, members });
const missingMember = () => new DiscordError('DISCORD_MEMBER_NOT_FOUND', 404);

function changeMember(members, { action, memberId, name, userId }) {
  if (!['addMember', 'updateMember', 'deleteMember'].includes(action))
    throw new DiscordError('DISCORD_INVALID_MEMBER');
  const existing = action === 'addMember' ? undefined : members.find(m => m.id === memberId);
  if (!existing && action !== 'addMember') throw missingMember();
  if (action === 'deleteMember') return members.filter(m => m !== existing);
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 50 ||
      /[\p{Cc}\p{Cf}@<>]|https?:|:\/\/|www\.|webhooks\/|discord\.gg\//iu.test(name.normalize('NFKC')) ||
      typeof userId !== 'string' || !/^[1-9][0-9]{14,19}$/.test(userId) || BigInt(userId) > 18446744073709551615n)
    throw new DiscordError('DISCORD_INVALID_MEMBER');
  if (members.some(m => m !== existing && (m.userId === userId || normalized(m.name) === normalized(name))))
    throw new DiscordError('DISCORD_DUPLICATE_MEMBER', 409);
  if (!existing && members.length >= MAX_DISCORD_MEMBERS) throw new DiscordError('DISCORD_MEMBER_LIMIT', 409);
  // Renaming is safe. A new recipient needs explicit reselection in every
  // workflow that previously mentioned the old Discord account.
  const id = existing?.userId === userId ? existing.id : randomUUID();
  const member = { id, name: name.trim(), userId };
  return existing ? members.map(m => m === existing ? member : m) : [...members, member];
}

// No webhook URLs in the graph, Yjs, workflow snapshots, run store or returned metadata.
// Scope the vault to a MySQL instance + schema as demo users can have identical IDs.
export function createDiscordVault(pool, env = process.env) {
  const root = env.OVERDRIVE_DISCORD_DIR || join(homedir(), '.overdrive', 'discord');
  async function forAccount(userId, db = pool) {
    if (!isAbsolute(root) || (env.NODE_ENV === 'production' && !env.OVERDRIVE_DISCORD_DIR))
      throw new DiscordError('DISCORD_UNAVAILABLE', 503);
    const [[{ instance, schemaName }]] = await db.query('SELECT @@server_uuid AS instance, DATABASE() AS schemaName');
    const scope = hash(JSON.stringify([instance, schemaName, userId]));
    const dir = join(root, scope);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const key = await vaultKey(root, env);
    if (key.length !== 32) throw new DiscordError('DISCORD_UNAVAILABLE', 503);

    async function entries() {
      const files = (await readdir(dir)).filter(file => /^[0-9a-f]{64}\.enc$/.test(file));
      const rows = await Promise.all(files.map(async file => {
        let bytes;
        try { bytes = await readFile(join(dir, file)); }
        catch (error) { if (error.code === 'ENOENT') return; throw error; }
        // Existing files use a hashed name and have no members. Keep their
        // file and associated data stable, even after a connection is renamed.
        return { members: [], ...unseal(key, scope + file, bytes), file, revision: hash(bytes) };
      }));
      return rows.filter(Boolean);
    }
    function find(records, id) {
      const record = records.find(item => item.id === id);
      if (!record) throw new DiscordError('DISCORD_CONNECTION_NOT_FOUND', 404);
      return record;
    }
    function mutate(work) {
      return withAccountLock(pool, scope, dir, async () => work(await entries()));
    }
    async function save(records, record, replace) {
      const { id, file, name, url, members } = record;
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 50 || /[\p{Cc}]|https?:|webhooks\//iu.test(name))
        throw new DiscordError('DISCORD_INVALID_NAME');
      if (records.some(r => r.id !== id && normalized(r.name) === normalized(name)))
        throw new DiscordError('DISCORD_DUPLICATE', 409);
      const value = { id, name: name.trim(), url, members };
      const bytes = seal(key, scope + file, value);
      await publish(dir, join(dir, file), bytes, replace);
      return metadata({ ...value, revision: hash(bytes) });
    }
    function edit(id, revision, patch) {
      return mutate(records => {
        const record = find(records, id);
        if (record.revision !== revision) throw new DiscordError('DISCORD_CHANGED', 409);
        return save(records, { ...record, ...patch(record) }, true);
      });
    }
    return {
      async list() { return (await entries()).map(metadata); },
      add(name, url) {
        return mutate(records => {
          if (records.length >= 20) throw new DiscordError('DISCORD_LIMIT', 409);
          const id = randomUUID();
          return save(records, { id, file: hash(id) + '.enc', name, url, members: [] }, false);
        });
      },
      update(id, { revision, name, url }) {
        return edit(id, revision, record => ({ name, url: url ?? record.url }));
      },
      editMember(id, input) {
        return edit(id, input.revision, record => ({ members: changeMember(record.members, input) }));
      },
      remove(id, revision) {
        return mutate(records => {
          const record = find(records, id);
          if (revision !== undefined && record.revision !== revision) throw new DiscordError('DISCORD_CHANGED', 409);
          return unlink(join(dir, record.file));
        });
      },
      async resolve(id) { return find(await entries(), id).url; },
      async resolveDelivery(id, memberIds = []) {
        const { url, members } = find(await entries(), id);
        if (!validDiscordMemberIds(memberIds)) throw new DiscordError('DISCORD_INVALID_MEMBER');
        const userIds = memberIds.map(memberId => {
          const member = members.find(m => m.id === memberId);
          if (!member) throw missingMember();
          return member.userId;
        });
        return { url, userIds };
      },
    };
  }
  return { forAccount };
}
