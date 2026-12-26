import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, link, unlink, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export class DiscordError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

const hash = value => createHash('sha256').update(value).digest('hex');

// Publish a complete file without replacing a key/connection created concurrently.
async function createFile(directory, file, data) {
  const temp = join(directory, randomUUID() + '.tmp');
  await writeFile(temp, data, { flag: 'wx', mode: 0o600 });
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
  try { await createFile(root, path, randomBytes(32)); }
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
      return Promise.all(files.map(async file => ({
        file, ...unseal(key, scope + file, await readFile(join(dir, file))),
      })));
    }
    async function find(id) {
      const record = (await entries()).find(item => item.id === id);
      if (!record) throw new DiscordError('DISCORD_CONNECTION_NOT_FOUND', 404);
      return record;
    }
    return {
      async list() { return (await entries()).map(({ id, name }) => ({ id, name })); },
      async add(name, url) {
        if ((await entries()).length >= 20) throw new DiscordError('DISCORD_LIMIT', 409);
        const id = randomUUID();
        const file = hash(name.normalize('NFKC').toLowerCase()) + '.enc';
        try { await createFile(dir, join(dir, file), seal(key, scope + file, { id, name, url })); }
        catch (error) {
          if (error.code === 'EEXIST') throw new DiscordError('DISCORD_DUPLICATE', 409);
          throw error;
        }
        return { id, name };
      },
      async remove(id) { await unlink(join(dir, (await find(id)).file)); },
      async resolve(id) { return (await find(id)).url; },
    };
  }
  return { forAccount };
}
