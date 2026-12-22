[CmdletBinding()]
param(
  [int]$WebPort = 5173,
  [int]$ApiPort = 8787,
  [int]$ExecutionPort = 3001,
  [int]$MySqlPort = 3306,
  [string]$MySqlHost = '127.0.0.1',
  [string]$MySqlDatabase = 'overdrive',
  [string]$MySqlUser = 'overdrive_app',
  [switch]$AnonymousDev,
  [string[]]$AnonymousAllowedClientIp = @(),
  [switch]$StopOnly,
  [ValidateRange(1,600)][int]$PublicTimeoutSeconds = 90,
  [ValidateRange(1,600)][int]$TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
$previousNodeEnvironment = $env:NODE_ENV
if ($AnonymousDev -and $previousNodeEnvironment -eq 'production') { throw 'Anonymous development mode cannot run with NODE_ENV=production.' }
if ($AnonymousDev -and $AnonymousAllowedClientIp.Count -eq 0) {
  throw 'Anonymous Cloudflare mode requires -AnonymousAllowedClientIp with the exact public IP address of each trusted tester.'
}
if ($AnonymousDev) {
  foreach ($clientIp in $AnonymousAllowedClientIp) {
    $parsedClientIp = $null
    if (-not [System.Net.IPAddress]::TryParse($clientIp, [ref]$parsedClientIp)) {
      throw 'Each AnonymousAllowedClientIp value must be one exact IPv4 or IPv6 address.'
    }
  }
}
$repoRoot = Split-Path -Parent $PSScriptRoot
$rootEnvPath = Join-Path $repoRoot '.env.local'
$webEnvPath = Join-Path $repoRoot 'apps\web\.env.local'
$logDir = Join-Path $repoRoot '.tmp\quick-tunnel'
$processStatePath = Join-Path $logDir 'processes.json'
$startedProcesses = @()
$userCloudflaredDir = Join-Path $env:USERPROFILE 'bin'
$userCloudflaredExe = Join-Path $userCloudflaredDir 'cloudflared.exe'
if (Test-Path $userCloudflaredExe) { $env:Path = "$userCloudflaredDir;$env:Path" }

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Command not found: $Name. Install it and add it to PATH."
  }
}

function Save-StartedProcess([System.Diagnostics.Process]$Process) {
  $script:startedProcesses += [pscustomobject]@{
    pid = $Process.Id
    name = $Process.ProcessName
    startTime = $Process.StartTime.ToUniversalTime().ToString('o')
  }
  ConvertTo-Json -InputObject @($script:startedProcesses) -Compress | Set-Content -LiteralPath $processStatePath -Encoding UTF8
}

function Stop-PreviousCloudflareSession {
  if (!(Test-Path -LiteralPath $processStatePath -PathType Leaf)) { return }
  $json = Get-Content -LiteralPath $processStatePath -Raw
  if ($json -match '^\s*\[\s*\]\s*$') {
    Remove-Item -LiteralPath $processStatePath
    return
  }
  $previous = @($json | ConvertFrom-Json)
  foreach ($record in $previous) {
    if ($record.name -notin @('powershell', 'cloudflared') -or $record.pid -notmatch '^\d+$') {
      throw 'Unexpected process record. Check .tmp/quick-tunnel/processes.json before restarting.'
    }
    $process = Get-Process -Id ([int]$record.pid) -ErrorAction SilentlyContinue
    if (!$process -or $process.ProcessName -ne $record.name -or
        $process.StartTime.ToUniversalTime().ToString('o') -ne $record.startTime) { continue }
    Write-Host "Stopping previous $($record.name) process (PID $($process.Id))..."
    if ($process.ProcessName -eq 'cloudflared') {
      Stop-Process -InputObject $process -ErrorAction Stop
    } else {
      $stop = Start-Process -FilePath 'taskkill.exe' -ArgumentList @('/PID', [string]$process.Id, '/T', '/F') -WindowStyle Hidden -Wait -PassThru
      if ($stop.ExitCode -ne 0 -and !$process.HasExited) { throw "Could not stop the previous process tree (PID $($process.Id))." }
    }
    if (!$process.WaitForExit(5000)) { throw "Previous process did not stop (PID $($process.Id))." }
  }
  Remove-Item -LiteralPath $processStatePath
}

function Test-Port([string]$HostName, [int]$Port) {
  $client = [Net.Sockets.TcpClient]::new()
  try {
    $pending = $client.ConnectAsync($HostName, $Port)
    if (!$pending.Wait(1500)) { return $false }
    return $client.Connected
  } catch {
    $cause = $_.Exception.GetBaseException()
    if ($cause.SocketErrorCode -eq 'ConnectionRefused') { return $false }
    throw
  } finally { $client.Dispose() }
}

function Wait-ForPort([string]$HostName, [int]$Port, [int]$TimeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    if (Test-Port $HostName $Port) { return }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "Service did not start listening on ${HostName}:$Port within $TimeoutSeconds seconds."
}

function Read-MySqlPassword {
  $securePassword = Read-Host 'MySQL password (input is hidden and never written to a file)' -AsSecureString
  $passwordPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPtr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPtr)
  }
}

function Get-MySqlPassword {
  $envFile = Join-Path $repoRoot '.env'
  if (Test-Path -LiteralPath $envFile -PathType Leaf) {
    $readPassword = @'
const { readFileSync } = require('node:fs');
const { parseEnv } = require('node:util');
try {
  const config = parseEnv(readFileSync(process.argv[1], 'utf8'));
  if ((config.MYSQL_HOST ?? '127.0.0.1') === process.env.MYSQL_HOST &&
      (config.MYSQL_PORT ?? '3306') === process.env.MYSQL_PORT &&
      (config.MYSQL_DATABASE ?? 'overdrive') === process.env.MYSQL_DATABASE &&
      (config.MYSQL_USER ?? 'overdrive_app') === process.env.MYSQL_USER && config.MYSQL_PASSWORD) {
    process.stdout.write(JSON.stringify(config.MYSQL_PASSWORD));
  }
} catch {
  process.exitCode = 1;
}
'@
    $value = & node -e $readPassword $envFile
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the project .env file.' }
    if ($value) {
      Write-Host 'Using MySQL password from the project .env.'
      return ($value | ConvertFrom-Json)
    }
  }
  $passwordFile = Join-Path $repoRoot 'infra\secrets\mysql-app.txt'
  if (Test-Path -LiteralPath $passwordFile -PathType Leaf) {
    return [System.IO.File]::ReadAllText($passwordFile).TrimEnd("`r", "`n")
  }
  return Read-MySqlPassword
}

function Wait-ForApi([int]$Port, [int]$Timeout) {
  $deadline = (Get-Date).AddSeconds($Timeout)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/healthz" -UseBasicParsing -TimeoutSec 3
      if ($health.StatusCode -eq 200 -and ($health.Content | ConvertFrom-Json).schemaVersion -eq "V4.2-S14") { return $health.Content }
    } catch { }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "API did not pass the database health check within $Timeout seconds. Check the API terminal and stop any older API process."
}

function Wait-ForExecution([int]$Port, [int]$Timeout) {
  $deadline = (Get-Date).AddSeconds($Timeout)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3
      if ($health.StatusCode -eq 200 -and ($health.Content | ConvertFrom-Json).schemaVersion -eq "V4.2-S14") { return $health.Content }
    } catch { }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "Execution API did not pass the health check within $Timeout seconds. Check the execution API terminal and stop any older execution process."
}

function Read-TunnelLogContent([string[]]$LogPaths) {
  $chunks = foreach ($logPath in $LogPaths) {
    if (Test-Path -LiteralPath $logPath) {
      Get-Content -LiteralPath $logPath -Raw -ErrorAction SilentlyContinue
    }
  }
  return $chunks -join [Environment]::NewLine
}

function Wait-ForTunnelUrl(
  [string[]]$LogPaths,
  [System.Diagnostics.Process]$TunnelProcess,
  [int]$Timeout
) {
  Write-Host ("Waiting for Cloudflare URL in {0}..." -f ($LogPaths -join ', ')) -ForegroundColor DarkCyan
  $deadline = (Get-Date).AddSeconds($Timeout)
  while ((Get-Date) -lt $deadline) {
    $content = Read-TunnelLogContent $LogPaths
    $match = [regex]::Match($content, 'https://[a-z0-9-]+\.trycloudflare\.com')
    if ($match.Success) {
      Start-Sleep -Milliseconds 250
      if ($TunnelProcess.HasExited) {
        throw "cloudflared exited with code $($TunnelProcess.ExitCode) immediately after producing a URL. Check $($LogPaths -join ', ')."
      }
      return $match.Value
    }
    if ($content -match 'status(?:=|\s+)429|HTTP(?:/[0-9.]+)?\s+429|Too Many Requests') {
      throw 'Cloudflare Quick Tunnel returned 429. This network is temporarily rate-limited; do not retry repeatedly. Wait, then try again.'
    }
    if ($TunnelProcess.HasExited) {
      throw "cloudflared exited with code $($TunnelProcess.ExitCode) before producing a URL. Check $($LogPaths -join ', ')."
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Cloudflare Tunnel did not produce a URL within $Timeout seconds. Check $($LogPaths -join ', ')."
}

function Wait-PublicEndpoint([string]$Url, [System.Diagnostics.Process]$Tunnel, [int]$Timeout) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $last = ''
  do {
    if ($Tunnel.HasExited) { throw "cloudflared exited ($($Tunnel.ExitCode)). Check .tmp/quick-tunnel." }
    $reason = 'unexpected homepage'
    foreach ($path in @('/', '/backend/healthz')) {
      $remaining = [Math]::Ceiling($Timeout - $clock.Elapsed.TotalSeconds)
      if ($remaining -le 0) { break }
      try {
        $response = Invoke-WebRequest -Uri ($Url + $path) -UseBasicParsing -MaximumRedirection 0 -TimeoutSec ([Math]::Min(5.0, $remaining)) -Headers @{'Cache-Control'='no-cache'}
        if ($response.StatusCode -ne 200) { $reason = "HTTP $($response.StatusCode)"; break }
        $body = $response.Content
        if ($body -is [byte[]]) { $body = [Text.Encoding]::UTF8.GetString($body) }
        if ($path -eq '/') {
          if ($body -notmatch '/src/main\.tsx') { break }
          $reason = 'unexpected API health response'
        } else {
          $health = $body | ConvertFrom-Json
          if ($health.ok -eq $true -and $health.database -eq 'up' -and $health.schemaVersion -eq 'V4.2-S14') { return }
        }
      } catch {
        $failure = $_.Exception
        if ($failure.Response) { $reason = "HTTP $([int]$failure.Response.StatusCode)" }
        elseif ($failure.Status -eq 'NameResolutionFailure') { $reason = 'DNS lookup failed' }
        elseif ($failure.Status) { $reason = [string]$failure.Status }
        else { $reason = $failure.GetBaseException().GetType().Name }
        break
      }
    }
    if ($reason -eq 'HTTP 429') { throw 'Cloudflare rate limit (429). Wait before retrying.' }
    $detail = "$path ($reason)"
    if ($detail -ne $last) { Write-Host "Waiting for public HTTPS $detail"; $last = $detail }
    Start-Sleep -Milliseconds 1500
  } while ($clock.Elapsed.TotalSeconds -lt $Timeout)
  throw "Public HTTPS failed after $Timeout seconds at $last. Check DNS for $(([uri]$Url).Host), network and .tmp/quick-tunnel logs."
}

if (!$StopOnly) {
  Require-Command 'npm.cmd'
  Require-Command 'cloudflared'
}
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
# Prevent simultaneous launchers from stopping a session that is still starting.
$startupLock = [System.IO.File]::Open((Join-Path $logDir 'startup.lock'), 'OpenOrCreate', 'Write', 'None')
$ready = $false
try {
Stop-PreviousCloudflareSession
if ($StopOnly) { Write-Host 'Project Cloudflare session stopped.'; return }
if (Test-Port '127.0.0.1' $ApiPort) { throw "API is already running; stop it so the exact Cloudflare Origin allowlist can be applied." }
if (Test-Port '127.0.0.1' $ExecutionPort) { throw "Execution API is already running; stop it so the exact Cloudflare Origin allowlist can be applied." }
if (Test-Port '127.0.0.1' $WebPort) {
  throw "Vite is already using 127.0.0.1:$WebPort. Stop it before Cloudflare mode so it can load the proxy environment."
}
$webServerLog = Join-Path $logDir 'web-server.log'
$tunnelStdoutLog = Join-Path $logDir 'cloudflare-tunnel.stdout.log'
$tunnelStderrLog = Join-Path $logDir 'cloudflare-tunnel.stderr.log'
$tunnelPidPath = Join-Path $logDir 'cloudflared.pid'
$legacyTunnelLogs = @(
  (Join-Path $logDir 'api-tunnel.log'),
  (Join-Path $logDir 'web-tunnel.log')
)
Remove-Item @($webServerLog, $tunnelStdoutLog, $tunnelStderrLog, $tunnelPidPath) -Force -ErrorAction SilentlyContinue
Remove-Item $legacyTunnelLogs -Force -ErrorAction SilentlyContinue

if (-not (Test-Port $MySqlHost $MySqlPort)) {
  throw "MySQL is not listening on ${MySqlHost}:$MySqlPort. Start the MySQL Server first."
}

$env:VITE_COLLAB_WS_URL = '/collab'
$env:VITE_API_BASE_URL = '/backend'
$env:OVERDRIVE_MAIN_API_PROXY_TARGET = "http://127.0.0.1:$ApiPort"
$env:OVERDRIVE_EXECUTION_API_PROXY_TARGET = "http://127.0.0.1:$ExecutionPort"

  Write-Host 'Starting the Vite frontend...' -ForegroundColor Cyan
  $env:PORT = $null
  $viteProcess = Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoProfile', '-Command', ("npm.cmd run dev --workspace web -- --port {0} *>&1 | Tee-Object -FilePath '{1}'" -f $WebPort, $webServerLog.Replace("'", "''"))
  ) -PassThru
  Save-StartedProcess $viteProcess
  Wait-ForPort '127.0.0.1' $WebPort $TimeoutSeconds

  Write-Host 'Creating the single Cloudflare Quick Tunnel...' -ForegroundColor Cyan
  $cloudflaredCommand = Get-Command 'cloudflared' -ErrorAction Stop
  $tunnelProcess = Start-Process `
    -FilePath $cloudflaredCommand.Source `
    -WorkingDirectory $repoRoot `
    -ArgumentList @('tunnel', '--url', "http://127.0.0.1:$WebPort") `
    -RedirectStandardOutput $tunnelStdoutLog `
    -RedirectStandardError $tunnelStderrLog `
    -WindowStyle Hidden `
    -PassThru
  Save-StartedProcess $tunnelProcess
  $webUrl = Wait-ForTunnelUrl `
    -LogPaths @($tunnelStdoutLog, $tunnelStderrLog) `
    -TunnelProcess $tunnelProcess `
    -Timeout $TimeoutSeconds
  $utf8WithoutBom = [System.Text.UTF8Encoding]::new($false)
  [System.IO.File]::WriteAllText($tunnelPidPath, [string]$tunnelProcess.Id, $utf8WithoutBom)
$wsUrl = (($webUrl -replace '^https://', 'wss://').TrimEnd('/')) + '/collab'
$apiUrl = $webUrl.TrimEnd('/') + '/backend'

# Bind browser requests to this Quick Tunnel's exact public origin.
$env:MYSQL_HOST = $MySqlHost
$env:MYSQL_PORT = [string]$MySqlPort
$env:MYSQL_DATABASE = $MySqlDatabase
$env:MYSQL_USER = $MySqlUser
$env:PORT = [string]$ApiPort
$env:API_CORS_ORIGIN = $webUrl
$env:MYSQL_PASSWORD = Get-MySqlPassword
if ($AnonymousDev) {
  $env:NODE_ENV = 'development'
  $env:OVERDRIVE_ANONYMOUS_DEV = '1'
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = ($AnonymousAllowedClientIp -join ',')
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = $webUrl
} else {
  $env:OVERDRIVE_ANONYMOUS_DEV = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = $null
}
try {
Write-Host 'Starting the API with the exact Cloudflare Origin allowlist...' -ForegroundColor Cyan
$apiProcess = Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoProfile', '-Command', 'npm.cmd run dev --workspace api'
) -PassThru
Save-StartedProcess $apiProcess
$apiHealth = Wait-ForApi $ApiPort $TimeoutSeconds
$env:API_PORT = [string]$ExecutionPort
$env:EXECUTION_ALLOWED_ORIGINS = $webUrl
Write-Host 'Starting the workflow execution API...' -ForegroundColor Cyan
$executionProcess = Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoProfile', '-Command', 'npm.cmd run dev:execution'
) -PassThru
Save-StartedProcess $executionProcess
$executionHealth = Wait-ForExecution $ExecutionPort $TimeoutSeconds
} finally {
  $env:MYSQL_PASSWORD = $null
  $env:OVERDRIVE_ANONYMOUS_DEV = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = $null
  $env:NODE_ENV = $previousNodeEnvironment
}

Wait-PublicEndpoint $webUrl $tunnelProcess $PublicTimeoutSeconds
$ready = $true
Write-Host ("Quick Tunnel: {0}" -f $webUrl) -ForegroundColor Green

Write-Host ''
Write-Host 'Cloudflare mode started.' -ForegroundColor Green
Write-Host "Frontend:    $($webUrl.TrimEnd('/'))/"
Write-Host "Demo:        $($webUrl.TrimEnd('/'))/workflows/demo"
Write-Host "WebSocket:   $wsUrl"
Write-Host "API:         $apiUrl"
Write-Host "Execution:   $webUrl/api/public (proxied to local port $ExecutionPort)"
Write-Host ("Database:    local {0}:{1}/{2}" -f $MySqlHost, $MySqlPort, $MySqlDatabase)
Write-Host "Health check: $apiHealth"
Write-Host "Execution health: $executionHealth"
Write-Host "Tunnel PID:  $($tunnelProcess.Id) (stop all project services with npm.cmd run stop:cloudflare)"
Write-Host 'Keep the Vite, API, execution API, and cloudflared processes running.' -ForegroundColor Yellow
} finally {
  try {
    if (!$ready -and $startedProcesses.Count -gt 0) { Stop-PreviousCloudflareSession }
  } finally { $startupLock.Dispose() }
}
