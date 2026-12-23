import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const resolver = fileURLToPath(new URL('../../../scripts/resolve-npm.ps1', import.meta.url));

test('Windows launchers prefer working npm.cmd and fall back to npm', { skip: process.platform !== 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'npm probe '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const probe = () => spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolver],
    { cwd: dir, env: { ...process.env, PATH: dir }, encoding: 'utf8', windowsHide: true });

  const missing = probe();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /PATH/);
  writeFileSync(join(dir, 'npm.ps1'), "if ($args[0] -eq '--version') { '10.1.0' }");
  assert.equal(probe().stdout.trim(), 'npm');
  writeFileSync(join(dir, 'npm.cmd'), '@exit /b 1\r\n');
  assert.equal(probe().stdout.trim(), 'npm');
  writeFileSync(join(dir, 'npm.cmd'), '@echo 10.2.0\r\n');
  assert.equal(probe().stdout.trim(), 'npm.cmd');
});
