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
$launcherSource = $ast.Extent.Text
Assert-Check ($ast.ParamBlock.Parameters.Name.VariablePath.UserPath -contains 'WatchBackend') 'Explicit backend watch option missing'
Assert-Check ($launcherSource.Contains('run dev:api:stable$backendWatchArgument')) 'Main API must use stable runner by default'
Assert-Check ($launcherSource.Contains('run dev:execution:stable$backendWatchArgument')) 'Execution API must use stable runner by default'
Assert-Check ($launcherSource.Contains("`$backendWatchArgument = ''")) 'Backend watch must be opt-in'
Assert-Check ($launcherSource.IndexOf('startup-check.mjs') -lt $launcherSource.IndexOf("`nStop-PreviousCloudflareSession")) 'Database preflight must precede replacement of existing services'
Assert-Check (!$launcherSource.Contains("`$env:VITE_COLLAB_DIAGNOSTICS = '1'")) 'Launcher must not force browser diagnostic uploads'
Assert-Check ($launcherSource.Contains("`$env:VITE_CONNECTION_DIAGNOSTICS = '1'")) 'Local browser diagnostics must use their own switch'
foreach ($key in 'OVERDRIVE_CONNECTION_DIAGNOSTICS','OVERDRIVE_CONNECTION_LOG_DIR','VITE_COLLAB_DIAGNOSTICS','VITE_CONNECTION_DIAGNOSTICS') {
  Assert-Check ($launcherSource.Contains("'$key'")) 'Diagnostic environment snapshot missing'
}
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
function Test-TunnelSocket {
  $script:probes++
  if ($scenario -eq 'recover' -and $probes -gt 1) { return 'PONG' }
  return $scenario
}
$scenario = 'recover'
$probes = 0
Wait-PublicSocket 'https://example.invalid' $self
Assert-Check ($probes -eq 2) 'WSS did not recover on retry'
foreach ($scenario in 'HTTP_403','HTTP_429','HTTP_404','PROBE_TOKEN_MISSING','PONG_TIMEOUT') {
  $probes = 0
  try {
    Wait-PublicSocket 'https://example.invalid' $self
    throw 'Unexpected WSS success'
  } catch {
    if (!$_.Exception.Message.Contains($scenario.Replace('HTTP_429','429'))) { throw }
  }
  $expected = if ($scenario -eq 'PONG_TIMEOUT') { 3 } else { 1 }
  Assert-Check ($probes -eq $expected) 'Incorrect retry count'
}
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
try {
  $port = $listener.LocalEndpoint.Port
  Assert-Check (Test-Port '127.0.0.1' $port) 'Listener not detected'
} finally { $listener.Stop() }
Assert-Check (!(Test-Port '127.0.0.1' $port)) 'Closed port detected as open'
$processStatePath = [IO.Path]::GetTempFileName()
try {
  foreach ($empty in '[]', ' [ ] ') {
    Set-Content -LiteralPath $processStatePath -Value $empty
    Stop-PreviousCloudflareSession
    Assert-Check (!(Test-Path -LiteralPath $processStatePath)) 'Empty session file retained'
  }
  Set-Content -LiteralPath $processStatePath -Value '{'
  try {
    Stop-PreviousCloudflareSession
    throw 'Malformed JSON was accepted'
  } catch { if ($_.Exception.Message -notmatch 'processes.json') { throw } }
  $startedProcesses = @()
  $child = Start-Process powershell.exe -ArgumentList '-NoProfile -Command Start-Sleep -Seconds 30' -WindowStyle Hidden -PassThru
  Save-StartedProcess $child
  $startedProcesses += [pscustomobject]@{ pid = $child.Id; name = 'cloudflared'; startTime = 'stale' }
  ConvertTo-Json -InputObject $startedProcesses -Compress | Set-Content $processStatePath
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
