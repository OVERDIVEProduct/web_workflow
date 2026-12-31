import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import sharp from 'sharp';
import { uploadAccountAvatar, sendAccountAvatar, parseAvatarDataUrl, removeAccountAvatar } from '../src/accountAvatar.js';
import { runIsolatedAvatar, createAvatarProcessor, avatarWorkerCommand } from '../src/avatarProcessor.js';
import { avatarLimits as limits } from '../../../packages/shared/src/avatarLimits.js';

const dataUrl = (image, mime = 'image/png') => `data:${mime};base64,${image.toString('base64')}`;
const image = (width = 32, height = 24, channels = 4) => sharp({ create: { width, height, channels, background: { r: 20, g: 100, b: 180, alpha: 0.5 } } });
const invalid = code => error => error.code === code;

test('avatar removal clears both fields for the session account and is safe to repeat', async () => {
  const accounts = new Map([['one', { data: 'image', mime: 'image/webp' }], ['two', { data: 'other', mime: 'image/png' }]]);
  const pool = { async execute(sql, [id]) {
    assert.equal(sql, 'UPDATE user_accounts SET avatar_data = NULL, avatar_mime_type = NULL WHERE id = ?');
    if (accounts.has(id)) accounts.set(id, { data: null, mime: null });
  } };
  await removeAccountAvatar(pool, 'one'); await removeAccountAvatar(pool, 'one');
  assert.deepEqual(accounts.get('one'), { data: null, mime: null });
  assert.deepEqual(accounts.get('two'), { data: 'other', mime: 'image/png' });
  await assert.rejects(removeAccountAvatar({ execute: async () => { throw Error('database failed'); } }, 'one'), /database failed/);
});

test('PNG, JPEG and WebP decode fully and become correctly typed, bounded static WebP', async () => {
  for (const format of ['png', 'jpeg', 'webp']) {
    const input = await image(800, 600).toFormat(format).toBuffer();
    const result = await runIsolatedAvatar({ image: input, mime: `image/${format}` });
    const metadata = await sharp(result.data).metadata();
    assert.equal(result.mime, 'image/webp'); assert.equal(metadata.format, 'webp');
    assert.equal(metadata.width, 512); assert.equal(metadata.height, 384); assert.equal(metadata.pages ?? 1, 1);
    assert(result.data.length <= limits.outputBytes);
    await sharp(result.data).raw().toBuffer();
    if (format !== 'jpeg') assert.equal(metadata.hasAlpha, true);
  }
});
test('small avatars are not enlarged; EXIF orientation is applied before metadata removal', async () => {
  const input = await image(32, 16).jpeg().withMetadata({ orientation: 6 }).withExifMerge({ IFD0: { Artist: 'PRIVATE_AVATAR_METADATA' } }).toBuffer();
  assert(input.includes(Buffer.from('PRIVATE_AVATAR_METADATA')));
  const result = await runIsolatedAvatar({ image: Buffer.concat([input, Buffer.from('PRIVATE_TRAILER')]), mime: 'image/jpeg' });
  const metadata = await sharp(result.data).metadata();
  assert.equal(metadata.width, 16); assert.equal(metadata.height, 32);
  for (const key of ['exif', 'xmp', 'iptc', 'icc', 'orientation']) assert.equal(metadata[key], undefined);
  assert(!result.data.includes(Buffer.from('PRIVATE_AVATAR_METADATA'))); assert(!result.data.includes(Buffer.from('PRIVATE_TRAILER')));
});
test('fake signatures, truncated images, corrupt pixels and unsupported formats are rejected', async () => {
  const png = await image().png().toBuffer(), jpeg = await image().jpeg().toBuffer(), webp = await image().webp().toBuffer();
  const corrupt = Buffer.from(png); const idat = corrupt.indexOf(Buffer.from('IDAT')); corrupt[idat + 8] ^= 255;
  for (const [input, mime] of [[Buffer.from([137,80,78,71,13,10,26,10,1]), 'image/png'], [png.subarray(0, 40), 'image/png'],
    [jpeg.subarray(0, jpeg.length - 2), 'image/jpeg'], [webp.subarray(0, webp.length - 4), 'image/webp'], [corrupt, 'image/png']]) {
    await assert.rejects(runIsolatedAvatar({ image: input, mime }), invalid('AVATAR_INVALID_IMAGE'));
  }
  assert.throws(() => parseAvatarDataUrl(dataUrl(jpeg, 'image/png')), invalid('AVATAR_INVALID_IMAGE'));
  assert.throws(() => parseAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz4='), invalid('AVATAR_UNSUPPORTED_FORMAT'));
  assert.throws(() => parseAvatarDataUrl(dataUrl(png) + 'A'), invalid('AVATAR_INVALID_IMAGE'));
  assert.throws(() => parseAvatarDataUrl(dataUrl(Buffer.alloc(limits.inputBytes + 1))), invalid('AVATAR_TOO_LARGE'));
});
test('compressed large-pixel and over-wide images are rejected before pixel decompression', async () => {
  for (const [width, height] of [[4096, 4096], [4097, 1], [1, 4097]]) {
    const input = await image(width, height).png().toBuffer(); assert(input.length < limits.inputBytes);
    await assert.rejects(runIsolatedAvatar({ image: input, mime: 'image/png' }), invalid('AVATAR_DIMENSIONS_EXCEEDED'));
  }
});
test('a valid image at the 16-million-pixel boundary decodes within the real worker limits', async () => {
  const input = await image(4000, 4000).png().toBuffer();
  const result = await runIsolatedAvatar({ image: input, mime: 'image/png' });
  assert.equal(result.width, 512); assert.equal(result.height, 512);
});
test('animated PNG and WebP are explicitly rejected even if a decoder would read frame one', async () => {
  const png = await image().png().toBuffer();
  const actl = Buffer.alloc(20); actl.writeUInt32BE(8); actl.write('acTL', 4); actl.writeUInt32BE(2, 8);
  const apng = Buffer.concat([png.subarray(0, 33), actl, png.subarray(33)]);
  await assert.rejects(runIsolatedAvatar({ image: apng, mime: 'image/png' }), invalid('AVATAR_ANIMATION_UNSUPPORTED'));
  const webp = Buffer.alloc(30); webp.write('RIFF'); webp.writeUInt32LE(22, 4); webp.write('WEBPVP8X', 8); webp.writeUInt32LE(10, 16); webp[20] = 2;
  await assert.rejects(runIsolatedAvatar({ image: webp, mime: 'image/webp' }), invalid('AVATAR_ANIMATION_UNSUPPORTED'));
});
test('account admission happens before buffering; native concurrency and pending work are bounded', async () => {
  let active = 0, peak = 0, read = 0; const releases = [];
  const processor = createAvatarProcessor({ execute: () => new Promise(resolve => {
    peak = Math.max(peak, ++active); releases.push(() => { active--; resolve({ data: Buffer.from('ok') }); });
  }) });
  const readInput = async () => { read++; return {}; };
  const jobs = Array.from({ length: 6 }, (_, i) => processor.process(String(i), readInput));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(active, 2); assert.equal(read, 6);
  await assert.rejects(processor.process('0', readInput), invalid('AVATAR_PROCESSING_BUSY'));
  await assert.rejects(processor.process('other', readInput), invalid('AVATAR_PROCESSING_BUSY')); assert.equal(read, 6);
  for (let index = 0; index < 6; index++) { releases[index](); await new Promise(resolve => setImmediate(resolve)); }
  await Promise.all(jobs); assert.equal(peak, 2);
  const again = processor.process('0', readInput); await new Promise(resolve => setImmediate(resolve)); releases[6](); await again;
});
test('queued deadlines and cancelled uploads release admission without starting their decoder', async () => {
  let release, count = 0;
  const processor = createAvatarProcessor({ concurrency: 1, queueLimit: 2, timeoutMs: 50,
    execute: () => { count++; return new Promise(resolve => { release = resolve; }); } });
  const first = processor.process('a', async () => ({}));
  await new Promise(resolve => setImmediate(resolve));
  const controller = new AbortController();
  const cancelled = processor.process('b', async () => ({}), controller.signal);
  controller.abort(); await assert.rejects(cancelled, invalid('AVATAR_PROCESSING_TIMEOUT'));
  await assert.rejects(processor.process('c', async () => ({})), invalid('AVATAR_PROCESSING_TIMEOUT'));
  assert.equal(count, 1); release({}); await first;
});
test('HTTP upload writes only normalized bytes after success; failures preserve the existing avatar', async () => {
  const writes = []; let mode = 'real';
  const processor = createAvatarProcessor({ execute: args => mode === 'real' ? runIsolatedAvatar(args) : Promise.reject(Object.assign(Error(), { code: mode })) });
  const pool = { async execute(sql, params) { writes.push([sql, params]); } };
  const server = createServer(async (req, res) => { try { await uploadAccountAvatar({ req, res, pool, accountId: 'fixture', processor }); } catch { res.writeHead(500).end(); } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const put = body => fetch(origin, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    const input = await image().png().toBuffer();
    const result = await put({ dataUrl: dataUrl(input) }); assert.equal(result.status, 200); assert.deepEqual(await result.json(), { ok: true });
    assert.equal(writes.length, 1); assert.equal(writes[0][1][1], 'image/webp');
    const output = await sharp(writes[0][1][0]).metadata(); assert.equal(output.format, 'webp');
    const sent = {}; assert(sendAccountAvatar({ writeHead(status, headers) { sent.status = status; sent.headers = headers; }, end(data) { sent.data = data; } }, { avatar_data: writes[0][1][0], avatar_mime_type: writes[0][1][1] }));
    assert.equal(sent.headers['Content-Type'], 'image/webp'); assert.equal(sent.headers['Content-Length'], sent.data.length); assert.equal(sent.headers['X-Content-Type-Options'], 'nosniff');
    for (const [body, status] of [['{', 400], [{ dataUrl: dataUrl(Buffer.from([137,80,78,71,13,10,26,10,1])) }, 400], [' '.repeat(limits.requestBytes + 1), 413]]) {
      const failure = await put(body); assert.equal(failure.status, status); assert((await failure.json()).code.startsWith('AVATAR_')); assert.equal(writes.length, 1);
    }
    for (const code of ['AVATAR_PROCESSING_BUSY', 'AVATAR_PROCESSING_TIMEOUT', 'AVATAR_PROCESSING_UNAVAILABLE']) {
      mode = code; const failure = await put({ dataUrl: dataUrl(input) }); assert.equal(failure.status, code === 'AVATAR_PROCESSING_BUSY' ? 429 : 503);
      assert.equal((await failure.json()).code, code); assert.equal(writes.length, 1);
    }
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
test('worker launch is fail-closed on unsupported platforms and Linux uses allocation/CPU limits', () => {
  const command = avatarWorkerCommand('linux'); assert.equal(command.command, '/usr/bin/prlimit');
  assert(command.args.includes('--data=536870912')); assert(command.args.includes('--cpu=3'));
  assert.throws(() => avatarWorkerCommand('unsupported'), invalid('AVATAR_PROCESSING_UNAVAILABLE'));
});
