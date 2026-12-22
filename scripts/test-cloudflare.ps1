$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot 'start-cloudflare.ps1'
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$null, [ref]$errors)
if ($errors.Count) { throw $errors[0] }
# Load just the functions. Never launch the real app or access its session file.
foreach ($item in $ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]}, $false)) {
  . ([scriptblock]::Create($item.Extent.Text))
}
function Assert-Check($Result, $Message) { if (!$Result) { throw $Message } }
function Start-Sleep { param($Milliseconds) }
function Invoke-WebRequest {
  param($Uri, [switch]$UseBasicParsing, $MaximumRedirection, $TimeoutSec, $Headers)
  $script:calls++
  if ($mode -eq 'limit') { return @{StatusCode=429} }
  if ($calls -eq 1) { throw [Net.WebException]::new('test', [Net.WebExceptionStatus]::NameResolutionFailure) }
  if ($calls -eq 2) { return @{StatusCode=502} }
  if ($calls -eq 3) { return @{StatusCode=200;Content='wrong page'} }
  if ($Uri -eq 'https://example.invalid/') { return @{StatusCode=200;Content=[Text.Encoding]::UTF8.GetBytes('/src/main.tsx')} }
  if ($Uri -ne 'https://example.invalid/backend/healthz') { throw 'Unexpected route' }
  if ($calls -eq 5) { return @{StatusCode=200;Content='{"ok":false}'} }
  return @{StatusCode=200;Content='{"ok":true,"database":"up","schemaVersion":"V4.2-S14"}'}
}
$self = Get-Process -Id $PID
$calls = 0
Wait-PublicEndpoint 'https://example.invalid' $self 3
Assert-Check ($calls -eq 7) 'Unexpected probe count'
$mode = 'limit'
try {
  Wait-PublicEndpoint 'https://example.invalid' $self 3
  throw 'Expected rate limit'
} catch { if ($_.Exception.Message -notmatch '429') { throw } }
Assert-Check ($calls -eq 8) 'Retried rate limit'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
try {
  $port = $listener.LocalEndpoint.Port
  Assert-Check (Test-Port '127.0.0.1' $port) 'Listener not detected'
} finally { $listener.Stop() }
Assert-Check (!(Test-Port '127.0.0.1' $port)) 'Closed port detected as open'
$processStatePath = [IO.Path]::GetTempFileName()
try {
  $startedProcesses = @()
  $child = Start-Process powershell.exe -ArgumentList '-NoProfile -Command Start-Sleep -Seconds 30' -WindowStyle Hidden -PassThru
  Save-StartedProcess $child
  $original = Get-Content $processStatePath -Raw
  $startedProcesses[0].startTime = 'stale'
  ConvertTo-Json -InputObject $startedProcesses | Set-Content $processStatePath
  Stop-PreviousCloudflareSession
  Assert-Check (!$child.HasExited) 'Stopped unrelated process'
  Set-Content $processStatePath $original
  Stop-PreviousCloudflareSession
  Assert-Check ($child.WaitForExit(3000)) 'Session not stopped'
  Stop-PreviousCloudflareSession
} finally {
  if ($child -and !$child.HasExited) { $child.Kill() }
  Remove-Item -LiteralPath $processStatePath -ErrorAction SilentlyContinue
}
Write-Host 'Cloudflare startup checks passed.'
