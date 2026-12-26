import { spawn } from 'node:child_process';
import { watch as watchFiles, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnectionEventLog } from '../packages/shared/src/connectionEvents.js';

export function launchDevelopmentService({ role, entry, cwd, envFile, watch = false, logDirectory, sourceDirectories = [], root, env = process.env }) {
  if (!['main-api', 'execution'].includes(role)) throw new Error('Invalid development service');
  const log = createConnectionEventLog(logDirectory, role);
  log.write('service.start', { pid: process.pid, parentPid: process.ppid, mode: watch ? 'watch' : 'stable' });
  const args = [...(envFile ? [`--env-file-if-exists=${envFile}`] : []), ...(watch ? ['--watch', '--watch-preserve-output'] : []), entry];
  const child = spawn(process.execPath, args, { cwd, env, windowsHide: true, stdio: 'inherit' });
  log.write('service.spawn', { pid: child.pid, mode: watch ? 'watch' : 'stable' });
  const pending = new Map(), watchers = [], fingerprints = new Map();
  const signature = file => { const info = statSync(file); return `${info.size}:${info.mtimeMs}:${info.ctimeMs}`; };
  for (const directory of sourceDirectories) {
    try {
      const base = resolve(root, directory);
      const snapshot = (folder, prefix) => {
        for (const item of readdirSync(folder, { withFileTypes: true })) {
          const file = `${prefix}/${item.name}`;
          if (item.isDirectory()) snapshot(resolve(folder, item.name), file);
          else if (item.isFile() && /\.(?:js|json)$/.test(item.name)) {
            const absolute = resolve(folder, item.name);
            fingerprints.set(file, { hash: createHash('sha256').update(readFileSync(absolute)).digest('hex'), signature: signature(absolute) });
          }
        }
      };
      snapshot(base, directory);
      const observer = watchFiles(base, { recursive: true }, (_event, name) => {
        if (!name || !/\.(?:js|json)$/.test(String(name))) return;
        const file = `${directory}/${String(name).replaceAll('\\', '/')}`;
        if (pending.has(file) || pending.size >= 100) return;
        const timer = setTimeout(() => {
          pending.delete(file);
          try {
            const absolute = resolve(root, file), currentSignature = signature(absolute), previous = fingerprints.get(file);
            // Avoid re-reading a source when only access metadata generated an event.
            const hash = previous?.signature === currentSignature ? previous.hash : createHash('sha256').update(readFileSync(absolute)).digest('hex');
            fingerprints.set(file, { hash, signature: currentSignature });
            log.write('service.source_change', { file, change: previous?.hash === hash ? 'metadata-only' : 'content', mode: watch ? 'watch' : 'stable' });
          } catch { log.write('service.source_change', { file, mode: watch ? 'watch' : 'stable' }); }
        }, 100);
        timer.unref?.(); pending.set(file, timer);
      });
      observer.on('error', () => log.write('service.watch_error'));
      watchers.push(observer);
    } catch { log.write('service.watch_error'); }
  }
  let stopping = false;
  const stop = signal => {
    if (stopping || child.exitCode !== null || child.signalCode !== null) return; stopping = true;
    log.write('service.stop', { pid: child.pid, signal }); child.kill(signal);
  };
  const onInt = () => stop('SIGINT'), onTerm = () => stop('SIGTERM');
  process.on('SIGINT', onInt); process.on('SIGTERM', onTerm);
  const done = new Promise(resolveDone => {
    const complete = (code, signal) => {
      for (const observer of watchers) observer.close();
      for (const timer of pending.values()) clearTimeout(timer);
      process.off('SIGINT', onInt); process.off('SIGTERM', onTerm);
      log.write('service.exit', { pid: child.pid, ...(Number.isInteger(code) ? { code } : {}), signal: signal ?? 'OTHER' }); log.close();
      resolveDone({ code, signal });
    };
    child.once('exit', complete);
    child.once('error', () => { if (child.pid === undefined) complete(1, 'OTHER'); });
  });
  return { child, done, stop };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const role = process.argv[2], watching = process.argv.includes('--watch');
  if (!['main-api', 'execution'].includes(role) || process.argv.slice(3).some(value => value !== '--watch')) throw new Error('Usage: node scripts/run-development-service.mjs main-api|execution [--watch]');
  const root = fileURLToPath(new URL('../', import.meta.url));
  const cwd = resolve(root, 'apps/api');
  const runner = launchDevelopmentService({ role, root, cwd, entry: role === 'main-api' ? 'src/dev.js' : 'src/executionServer.js', envFile: resolve(root, '.env'), watch: watching,
    logDirectory: resolve(root, '.tmp/quick-tunnel'), sourceDirectories: ['apps/api/src', 'apps/worker/src', 'packages/shared/src'] });
  const result = await runner.done; process.exitCode = result.code ?? 1;
}
