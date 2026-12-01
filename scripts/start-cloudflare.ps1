[CmdletBinding()]
param(
  [int]$WebPort = 5173,
  [int]$CollabPort = 1234,
  [int]$ApiPort = 8787,
  [int]$ExecutionPort = 3001,
  [int]$MySqlPort = 3306,
  [string]$MySqlHost = '127.0.0.1',
  [string]$MySqlDatabase = 'overdrive',
  [string]$MySqlUser = 'overdrive_app',
  [int]$TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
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

function Wait-ForApi([int]$Port, [int]$Timeout) {
  $deadline = (Get-Date).AddSeconds($Timeout)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/healthz" -UseBasicParsing -TimeoutSec 3
      if ($health.StatusCode -eq 200) { return $health.Content }
    } catch { }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "API did not pass the database health check within $Timeout seconds. Check the API terminal."
}

function Wait-ForExecution([int]$Port, [int]$Timeout) {
  $deadline = (Get-Date).AddSeconds($Timeout)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3
      if ($health.StatusCode -eq 200) { return $health.Content }
    } catch { }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "Execution API did not pass the health check within $Timeout seconds. Check the execution API terminal."
}

function Wait-ForTunnelUrl([string]$LogPath, [int]$Timeout) {
  Write-Host ("Waiting for Cloudflare URL in {0}..." -f $LogPath) -ForegroundColor DarkCyan
  $deadline = (Get-Date).AddSeconds($Timeout)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $LogPath) {
      $content = Get-Content -LiteralPath $LogPath -Raw -ErrorAction SilentlyContinue
      $match = [regex]::Match($content, 'https://[a-z0-9-]+\.trycloudflare\.com')
      if ($match.Success) { return $match.Value }
      if ($content -match 'status 429|status=429|429') {
        throw 'Cloudflare Quick Tunnel returned 429. This network is temporarily rate-limited; do not retry repeatedly. Stop old cloudflared processes, wait, then try again.'
      }
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Cloudflare Tunnel did not produce a URL within $Timeout seconds. Check $LogPath."
}

function Write-FrontendEnv([string]$WebSocketUrl, [string]$ApiUrl) {
  $content = "VITE_COLLAB_WS_URL={0}{1}VITE_API_BASE_URL={2}{1}" -f $WebSocketUrl, [Environment]::NewLine, $ApiUrl
  $utf8WithoutBom = [System.Text.UTF8Encoding]::new($false)
  [System.IO.File]::WriteAllText($rootEnvPath, $content, $utf8WithoutBom)
  [System.IO.File]::WriteAllText($webEnvPath, $content, $utf8WithoutBom)
}

Require-Command 'npm'
Require-Command 'cloudflared'
Assert-NoCloudflaredProcess
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$collabServerLog = Join-Path $logDir 'collaboration-server.log'
$collabTunnelLog = Join-Path $logDir 'collaboration-tunnel.log'
$apiTunnelLog = Join-Path $logDir 'api-tunnel.log'
$webServerLog = Join-Path $logDir 'web-server.log'
$webTunnelLog = Join-Path $logDir 'web-tunnel.log'
Remove-Item $collabServerLog, $collabTunnelLog, $apiTunnelLog, $webServerLog, $webTunnelLog -Force -ErrorAction SilentlyContinue

if (-not (Test-Port $MySqlHost $MySqlPort)) {
  throw "MySQL is not listening on ${MySqlHost}:$MySqlPort. Start the MySQL Server first."
}

if (-not (Test-Port '127.0.0.1' $ApiPort)) {
  $env:MYSQL_HOST = $MySqlHost
  $env:MYSQL_PORT = [string]$MySqlPort
  $env:MYSQL_DATABASE = $MySqlDatabase
  $env:MYSQL_USER = $MySqlUser
  $env:PORT = [string]$ApiPort
  $env:API_CORS_ORIGIN = '*'
  $env:MYSQL_PASSWORD = Read-MySqlPassword
  Write-Host 'Starting API and checking the database connection...' -ForegroundColor Cyan
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', 'npm run dev --workspace api'
  ) | Out-Null
  $apiHealth = Wait-ForApi $ApiPort $TimeoutSeconds
  $env:MYSQL_PASSWORD = $null
} else {
  $apiHealth = Wait-ForApi $ApiPort $TimeoutSeconds
  Write-Host 'API is already running; skipping the MySQL password prompt.' -ForegroundColor Yellow
}

if (-not (Test-Port '127.0.0.1' $ExecutionPort)) {
  Write-Host 'Starting the workflow execution API...' -ForegroundColor Cyan
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', ("`$env:API_PORT = {0}; npm run dev:execution" -f $ExecutionPort)
  ) | Out-Null
  $executionHealth = Wait-ForExecution $ExecutionPort $TimeoutSeconds
} else {
  $executionHealth = Wait-ForExecution $ExecutionPort $TimeoutSeconds
  Write-Host 'Execution API is already running; skipping its startup.' -ForegroundColor Yellow
}

if (-not (Test-Port 'localhost' $CollabPort)) {
  Write-Host 'Starting the local WebSocket collaboration service...' -ForegroundColor Cyan
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', ("`$env:PORT = {0}; npm run dev:collab *>&1 | Tee-Object -FilePath '{1}'" -f $CollabPort, $collabServerLog)
  ) | Out-Null
  Wait-ForPort 'localhost' $CollabPort $TimeoutSeconds
}

Write-Host 'Creating the WebSocket Cloudflare Tunnel...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "cloudflared tunnel --url http://localhost:$CollabPort *>&1 | Tee-Object -FilePath '$collabTunnelLog'"
) | Out-Null
$wsUrl = (Wait-ForTunnelUrl $collabTunnelLog $TimeoutSeconds) -replace '^https://', 'wss://'
Write-Host ("WebSocket Tunnel: {0}" -f $wsUrl) -ForegroundColor Green

Write-Host 'Creating the API Cloudflare Tunnel...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "cloudflared tunnel --url http://127.0.0.1:$ApiPort *>&1 | Tee-Object -FilePath '$apiTunnelLog'"
) | Out-Null
$apiUrl = Wait-ForTunnelUrl $apiTunnelLog $TimeoutSeconds
Write-Host ("API Tunnel: {0}" -f $apiUrl) -ForegroundColor Green
Write-FrontendEnv -WebSocketUrl $wsUrl -ApiUrl $apiUrl

Write-Host 'Starting the Vite frontend...' -ForegroundColor Cyan
$env:PORT = $null
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "npm run dev *>&1 | Tee-Object -FilePath '$webServerLog'"
) | Out-Null
Wait-ForPort '127.0.0.1' $WebPort $TimeoutSeconds

Write-Host 'Creating the frontend Cloudflare Tunnel...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "cloudflared tunnel --url http://127.0.0.1:$WebPort *>&1 | Tee-Object -FilePath '$webTunnelLog'"
) | Out-Null
$webUrl = Wait-ForTunnelUrl $webTunnelLog $TimeoutSeconds
Write-Host ("Frontend Tunnel: {0}" -f $webUrl) -ForegroundColor Green

Write-Host ''
Write-Host 'Cloudflare mode started.' -ForegroundColor Green
Write-Host "Frontend:    $webUrl/workflows/demo"
Write-Host "WebSocket:   $wsUrl"
Write-Host "API:         $apiUrl"
Write-Host "Execution:   local http://127.0.0.1:$ExecutionPort (public requests use the frontend proxy)"
Write-Host ("Database:    local {0}:{1}/{2}" -f $MySqlHost, $MySqlPort, $MySqlDatabase)
Write-Host "Health check: $apiHealth"
Write-Host "Execution health: $executionHealth"
Write-Host 'Keep all cloudflared, Vite, API, and WebSocket windows open.' -ForegroundColor Yellow
