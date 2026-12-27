import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { avatarLimits as limits } from '../../../packages/shared/src/avatarLimits.js';

const codes = new Set(['AVATAR_INVALID_IMAGE', 'AVATAR_UNSUPPORTED_FORMAT', 'AVATAR_TOO_LARGE', 'AVATAR_DIMENSIONS_EXCEEDED', 'AVATAR_ANIMATION_UNSUPPORTED', 'AVATAR_PROCESSING_TIMEOUT', 'AVATAR_PROCESSING_UNAVAILABLE', 'AVATAR_PROCESSING_BUSY']);
export const avatarError = code => Object.assign(new Error(code), { code });

export function avatarWorkerCommand(platform = process.platform, worker = fileURLToPath(new URL('./avatarImageWorker.js', import.meta.url))) {
  if (platform === 'win32' && process.env.SystemRoot) return {
    command: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./avatarProcessWindows.ps1', import.meta.url)), '-NodeExecutable', process.execPath, '-WorkerPath', worker,
      '-MemoryBytes', String(limits.memoryBytes), '-CpuSeconds', String(limits.cpuSeconds)],
  };
  if (platform === 'linux') return { command: '/usr/bin/prlimit', args: [`--data=${limits.memoryBytes}`, `--cpu=${limits.cpuSeconds}`, '--', process.execPath, '--max-old-space-size=32', worker] };
  throw avatarError('AVATAR_PROCESSING_UNAVAILABLE');
}

export function runIsolatedAvatar({ image, mime, timeoutMs = limits.timeoutMs, signal, workerPath }) {
  if (signal?.aborted) return Promise.reject(avatarError('AVATAR_PROCESSING_TIMEOUT'));
  const { command, args } = avatarWorkerCommand(process.platform, workerPath);
  // Do not expose DB passwords, OAuth keys or NODE_OPTIONS to a native decoder.
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'PATH'].flatMap(key => process.env[key] ? [[key, process.env[key]]] : []));
  env.VIPS_CONCURRENCY = '1'; env.MALLOC_ARENA_MAX = '2';
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = []; let bytes = 0, failure;
    const kill = code => { if (!failure) failure = code; child.kill('SIGKILL'); };
    const abort = () => kill('AVATAR_PROCESSING_TIMEOUT');
    const timer = setTimeout(abort, Math.max(1, timeoutMs));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > limits.requestBytes) kill('AVATAR_PROCESSING_UNAVAILABLE');
      else chunks.push(chunk);
    });
    child.stderr.on('data', () => {}); // Decoder text can contain untrusted metadata; never log it.
    child.stdin.on('error', () => {});
    child.once('error', () => { failure = 'AVATAR_PROCESSING_UNAVAILABLE'; });
    child.once('close', code => {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (failure || code !== 0) return reject(avatarError(failure ?? 'AVATAR_PROCESSING_UNAVAILABLE'));
      try {
        const result = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
        if (result.code) throw avatarError(codes.has(result.code) ? result.code : 'AVATAR_PROCESSING_UNAVAILABLE');
        const data = typeof result.data === 'string' ? Buffer.from(result.data, 'base64') : null;
        if (!data?.length || data.length > limits.outputBytes || result.mime !== 'image/webp' ||
            !Number.isInteger(result.width) || !Number.isInteger(result.height) || result.width < 1 || result.height < 1 ||
            result.width > limits.outputEdge || result.height > limits.outputEdge ||
            data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP') throw avatarError('AVATAR_PROCESSING_UNAVAILABLE');
        resolve({ data, mime: result.mime, width: result.width, height: result.height });
      } catch (error) { reject(avatarError(codes.has(error.code) ? error.code : 'AVATAR_PROCESSING_UNAVAILABLE')); }
    });
    child.stdin.end(JSON.stringify({ mime, data: image.toString('base64') }));
  });
}

export function createAvatarProcessor({ execute = runIsolatedAvatar, concurrency = limits.concurrency, queueLimit = limits.queue, timeoutMs = limits.timeoutMs } = {}) {
  const accounts = new Set(), queue = []; let active = 0;
  const schedule = (input, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(avatarError('AVATAR_PROCESSING_TIMEOUT')); return; }
    const job = { input, signal, resolve, reject, deadline: performance.now() + timeoutMs, started: false };
    const cancel = () => {
      if (job.started) return; // Running native work releases its slot only after its process has closed.
      const index = queue.indexOf(job); if (index !== -1) queue.splice(index, 1);
      clearTimeout(job.timer); signal?.removeEventListener('abort', cancel); reject(avatarError('AVATAR_PROCESSING_TIMEOUT'));
    };
    job.cancel = cancel;
    job.timer = setTimeout(cancel, timeoutMs);
    signal?.addEventListener('abort', cancel, { once: true });
    queue.push(job); drain();
  });
  function drain() {
    while (active < concurrency && queue.length) {
      const job = queue.shift(); job.started = true; active++;
      clearTimeout(job.timer); job.signal?.removeEventListener('abort', job.cancel);
      const remaining = job.deadline - performance.now();
      Promise.resolve().then(() => {
        if (remaining <= 0 || job.signal?.aborted) throw avatarError('AVATAR_PROCESSING_TIMEOUT');
        return execute({ ...job.input, timeoutMs: remaining, signal: job.signal });
      }).then(job.resolve, job.reject).finally(() => { active--; drain(); });
    }
  }
  return {
    async process(accountId, readInput, signal) {
      // Reserve BEFORE reading the JSON/base64 body, bounding concurrent upload buffers too.
      if (accounts.has(accountId) || accounts.size >= concurrency + queueLimit) throw avatarError('AVATAR_PROCESSING_BUSY');
      accounts.add(accountId);
      try { return await schedule(await readInput(), signal); }
      finally { accounts.delete(accountId); }
    },
  };
}
export const accountAvatarProcessor = createAvatarProcessor();
