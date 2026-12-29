import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('local seed menu selects one verified operation and cancels safely', { skip: process.platform !== 'win32' }, t => {
  // The sandbox contains no .env, database scripts or real key. Intercept all Node calls.
  const root = mkdtempSync(join(tmpdir(), 'seed-menu-'));
  const seeds = join(root, 'seeds');
  const script = join(seeds, 'seed-local.ps1');
  const key = join(root, 'mock.pem');
  mkdirSync(seeds);
  copyFileSync(new URL('../../../seeds/seed-local.ps1', import.meta.url), script);
  writeFileSync(key, '-----BEGIN PUBLIC KEY-----\nfixture\n-----END PUBLIC KEY-----');
  t.after(() => { unlinkSync(key); unlinkSync(script); rmdirSync(seeds); rmdirSync(root); });

  const harness = String.raw`
    $ErrorActionPreference = 'Stop'
    function Read-Host($Prompt, [switch]$AsSecureString) {
      if ($AsSecureString) { return [Net.NetworkCredential]::new('mock', [guid]::NewGuid().ToString()).SecurePassword }
      return $answers.Dequeue()
    }
    function node {
      $global:LASTEXITCODE = 0
      switch ($args[0]) {
        'seeds/seed-local-preflight.mjs' {
          if ($args[1] -eq '--credentials') { $calls.Add('settings'); return '{"user":"mock","password":"mock"}' }
          $calls.Add('verify')
          return [guid]::NewGuid().ToString()
        }
        'seeds/seed.js' {
          $calls.Add($args[1])
          if ($failSeed) { Write-Host 'mock failure'; $global:LASTEXITCODE = 1 }
        }
        default { throw 'Unexpected node call' }
      }
    }
    function Test-Menu($keys, $expected, [switch]$ReadOnly) {
      $answers = [System.Collections.Queue]::new($keys.Split(','))
      $calls = [System.Collections.Generic.List[string]]::new()
      & .\seeds\seed-local.ps1 -PublicKeyPath (Resolve-Path .\mock.pem).Path -CheckOnly:$ReadOnly
      if ($answers.Count -or ($calls -join ',') -ne $expected) { throw "Input $keys got $calls, expected $expected" }
    }
  `;
  const run = cases => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', harness + cases], {
    cwd: root, windowsHide: true, encoding: 'utf8', timeout: 15000,
  });
  const result = run(`
    Test-Menu '' ''
    Test-Menu '0' ''
    Test-Menu '2,N' 'settings,verify'
    Test-Menu '1,y' 'settings,verify,seed'
    Test-Menu 'invalid,2,y' 'settings,verify,demo'
    Test-Menu '3,y' 'settings,verify,all'
    Test-Menu '1,y' 'settings,verify,check' -ReadOnly
    Test-Menu '2,y' 'settings,verify,demo-check' -ReadOnly
    Test-Menu '3,y' 'settings,verify,all-check' -ReadOnly
    Write-Host 'menu cases passed'
  `);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /menu cases passed/);
  assert.match(result.stdout, /Development \(5 accounts, 10 boards, including S26 permissions\)/);
  assert.match(result.stdout, /Demo \(5 accounts, 4 teams, 8 projects, 28 boards\)/);
  assert.match(result.stdout, /Import both \(10 accounts, 38 boards\)/);
  assert.match(result.stdout, /Check both \(10 accounts, 38 boards\)/);
  assert.match(result.stdout, /Upgrades preserve existing boards and permissions/);
  const failure = run("$failSeed = $true; Test-Menu '3,y' 'settings,verify,all'");
  assert.ifError(failure.error);
  assert.match(failure.stdout, /mock failure/);
  assert.notEqual(failure.status, 0);
});
