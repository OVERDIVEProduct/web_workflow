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
  [int]$TimeoutSeconds = 30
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
$userCloudflaredDir = Join-Path $env:USERPROFILE 'bin'
$userCloudflaredExe = Join-Path $userCloudflaredDir 'cloudflared.exe'
if (Test-Path $userCloudflaredExe) { $env:Path = "$userCloudflaredDir;$env:Path" }

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Command not found: $Name. Install it and add it to PATH."
  }
}

function Assert-NoCloudflaredProcess {
  $existing = @(Get-Process cloudflared -ErrorAction SilentlyContinue)
  if ($existing.Count -gt 0) {
    $ids = ($existing | ForEach-Object Id) -join ', '
    throw "A cloudflared process is already running (PID: $ids). Stop it before starting a new Quick Tunnel."
  }
}

function Test-Port([string]$HostName, [int]$Port) {
  return Test-NetConnection $HostName -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue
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
      if ($health.StatusCode -eq 200 -and ($health.Content | ConvertFrom-Json).schemaVersion -eq "V4.2-S13") { return $health.Content }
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
      if ($health.StatusCode -eq 200 -and ($health.Content | ConvertFrom-Json).schemaVersion -eq "V4.2-S13") { return $health.Content }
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

Require-Command 'npm'
Require-Command 'cloudflared'
Assert-NoCloudflaredProcess
if (Test-Port '127.0.0.1' $ApiPort) { throw "API is already running; stop it so the exact Cloudflare Origin allowlist can be applied." }
if (Test-Port '127.0.0.1' $ExecutionPort) { throw "Execution API is already running; stop it so the exact Cloudflare Origin allowlist can be applied." }
if (Test-Port '127.0.0.1' $WebPort) {
  throw "Vite is already using 127.0.0.1:$WebPort. Stop it before Cloudflare mode so it can load the proxy environment."
}
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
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

$viteProcess = $null
$tunnelProcess = $null
$tunnelReady = $false
try {
  Write-Host 'Starting the Vite frontend...' -ForegroundColor Cyan
  $env:PORT = $null
  $viteProcess = Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', ("npm run dev --workspace web -- --port {0} *>&1 | Tee-Object -FilePath '{1}'" -f $WebPort, $webServerLog)
  ) -PassThru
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
  $webUrl = Wait-ForTunnelUrl `
    -LogPaths @($tunnelStdoutLog, $tunnelStderrLog) `
    -TunnelProcess $tunnelProcess `
    -Timeout $TimeoutSeconds
  $utf8WithoutBom = [System.Text.UTF8Encoding]::new($false)
  [System.IO.File]::WriteAllText($tunnelPidPath, [string]$tunnelProcess.Id, $utf8WithoutBom)
  $tunnelReady = $true
} finally {
  if (-not $tunnelReady -and $null -ne $tunnelProcess -and -not $tunnelProcess.HasExited) {
    Stop-Process -Id $tunnelProcess.Id -Force -ErrorAction SilentlyContinue
    $tunnelProcess.WaitForExit(5000) | Out-Null
  }
  if (-not $tunnelReady -and $null -ne $viteProcess -and -not $viteProcess.HasExited) {
    Start-Process -FilePath 'taskkill.exe' `
      -ArgumentList @('/PID', [string]$viteProcess.Id, '/T', '/F') `
      -WindowStyle Hidden `
      -Wait | Out-Null
    $viteProcess.WaitForExit(5000) | Out-Null
  }
}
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
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', 'npm run dev --workspace api'
) | Out-Null
$apiHealth = Wait-ForApi $ApiPort $TimeoutSeconds
$env:API_PORT = [string]$ExecutionPort
$env:EXECUTION_ALLOWED_ORIGINS = $webUrl
Write-Host 'Starting the workflow execution API...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', 'npm run dev:execution'
) | Out-Null
$executionHealth = Wait-ForExecution $ExecutionPort $TimeoutSeconds
} finally {
  $env:MYSQL_PASSWORD = $null
  $env:OVERDRIVE_ANONYMOUS_DEV = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = $null
  $env:NODE_ENV = $previousNodeEnvironment
}

Write-Host ("Quick Tunnel: {0}" -f $webUrl) -ForegroundColor Green

Write-Host ''
Write-Host 'Cloudflare mode started.' -ForegroundColor Green
Write-Host "Frontend:    $webUrl/workflows/demo"
Write-Host "WebSocket:   $wsUrl"
Write-Host "API:         $apiUrl"
Write-Host "Execution:   $webUrl/api/public (proxied to local port $ExecutionPort)"
Write-Host ("Database:    local {0}:{1}/{2}" -f $MySqlHost, $MySqlPort, $MySqlDatabase)
Write-Host "Health check: $apiHealth"
Write-Host "Execution health: $executionHealth"
Write-Host "Tunnel PID:  $($tunnelProcess.Id) (stop with: Stop-Process -Id $($tunnelProcess.Id))"
Write-Host 'Keep the Vite, API, execution API, and cloudflared processes running.' -ForegroundColor Yellow
