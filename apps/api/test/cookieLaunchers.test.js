import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('PowerShell launchers parse and reject a running API with the wrong Cookie mode', {skip:process.platform!=='win32'},()=>{
  // Load only the health-check function via AST; never execute the launcher,
  // connect to a developer DB, start services, or stop existing processes.
  const script=String.raw`
$ErrorActionPreference='Stop'
foreach ($file in @('scripts/start-local.ps1','scripts/start-cloudflare.ps1','infra/start.ps1')) {
  $tokens=$null; $errors=$null
  $ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) $file),[ref]$tokens,[ref]$errors)
  if ($errors.Count -gt 0) { throw 'Launcher syntax invalid' }
  if ($file -eq 'infra/start.ps1') { continue }
  $definition=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Wait-ForApi'},$true)
  Invoke-Expression $definition.Extent.Text
  function Invoke-WebRequest { return @{StatusCode=200;Content=$script:mockHealth} }
  $expectedSecure=$file -like '*cloudflare*'
  $script:mockHealth=@{schemaVersion='V4.2-S14';cookieSecurity=@{secure=$expectedSecure;localHttp=(!$expectedSecure)}} | ConvertTo-Json -Compress
  $null=Wait-ForApi 1 1
  foreach ($state in @(@{schemaVersion='V4.2-S14'},@{schemaVersion='V4.2-S14';cookieSecurity=@{secure=(!$expectedSecure);localHttp=$expectedSecure}})) {
    $script:mockHealth=$state | ConvertTo-Json -Compress
    $rejected=$false
    try { $null=Wait-ForApi 1 1 } catch { if ($_.Exception.Message -match '^\[Cookie\]') { $rejected=$true } else { throw } }
    if (!$rejected) { throw 'Unsafe or unknown Cookie mode was accepted' }
  }
}
Write-Output 'Cookie launcher health modes passed'
`;
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{cwd:fileURLToPath(new URL('../../../',import.meta.url)),windowsHide:true,encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/Cookie launcher health modes passed/);
});
