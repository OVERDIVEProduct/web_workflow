import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runIsolatedAvatar } from '../src/avatarProcessor.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fixture(code) {
  await mkdir(resolve(root, '.tmp'), { recursive: true });
  const dir = await mkdtemp(resolve(root, '.tmp/avatar-resource-'));
  const file = resolve(dir, 'worker.mjs'), pid = resolve(dir, 'pid'), escaped = resolve(dir, 'escaped');
  await writeFile(file, `import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(pid)},String(process.pid));process.stdin.resume();\n${code.replaceAll('ESCAPED_FILE', JSON.stringify(escaped))}`);
  return { file, pid, escaped };
}
const supported = ['win32', 'linux'].includes(process.platform);
test('wall timeout terminates the actual decoder and only then releases its process handles', { skip: !supported }, async () => {
  const f = await fixture('setInterval(()=>{},1000);');
  const work = runIsolatedAvatar({ image: Buffer.from('fixture'), mime: 'image/png', workerPath: f.file, timeoutMs: 4000 });
  const rejected = assert.rejects(work, error => error.code === 'AVATAR_PROCESSING_TIMEOUT');
  let pid;
  for (let index = 0; index < 35; index++) {
    try { pid = Number(await readFile(f.pid, 'utf8')); break; } catch { await pause(100); }
  }
  assert(pid, 'fixture must start before the wall timeout'); await rejected;
  await pause(100); assert.throws(() => process.kill(pid, 0), 'decoder must not survive its wrapper');
});
test('native Buffer allocations are bounded by OS limits, not just the V8 heap setting', { skip: !supported }, async () => {
  const f = await fixture(`try { const buffers=[];for(let i=0;i<8;i++)buffers.push(Buffer.alloc(128*1024*1024,1));fs.writeFileSync(ESCAPED_FILE,'escaped');process.exit(0); } catch { process.exit(91); }`);
  await assert.rejects(runIsolatedAvatar({ image: Buffer.from('fixture'), mime: 'image/png', workerPath: f.file, timeoutMs: 8000 }), error => error.code === 'AVATAR_PROCESSING_UNAVAILABLE');
  assert(Number(await readFile(f.pid, 'utf8')) > 0);
  await assert.rejects(access(f.escaped));
});
test('CPU-bound decoder is terminated by its resource supervisor before escaping its CPU budget', { skip: !supported }, async () => {
  const f = await fixture(`const start=process.cpuUsage();let n=0;while(true){for(let i=0;i<1000000;i++)n=(n+i)|0;if(process.cpuUsage(start).user>6000000){fs.writeFileSync(ESCAPED_FILE,String(n));process.exit(0);}}`);
  await assert.rejects(runIsolatedAvatar({ image: Buffer.from('fixture'), mime: 'image/png', workerPath: f.file, timeoutMs: 15000 }), error => error.code === 'AVATAR_PROCESSING_UNAVAILABLE');
  assert(Number(await readFile(f.pid, 'utf8')) > 0);
  await assert.rejects(access(f.escaped));
});
