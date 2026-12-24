[CmdletBinding()]
param(
  [int]$WebPort = 5173,
  [int]$ApiPort = 8787,
  [int]$ExecutionPort = 3001,
  [int]$MySqlPort = 3306,
  [string]$MySqlHost = '127.0.0.1',
  [string]$MySqlDatabase = 'overdrive',
  [string]$MySqlUser = 'overdrive_app',
  [switch]$AnonymousDev
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$rootEnvPath = Join-Path $repoRoot '.env.local'
$webEnvPath = Join-Path $repoRoot 'apps\web\.env.local'
$executionMysqlPassword = $null
$previousNodeEnvironment = $env:NODE_ENV
$cookieEnvironmentKeys = @('GOOGLE_COOKIE_SECURE', 'API_CORS_ORIGIN', 'OVERDRIVE_BOARD_ALLOWED_ORIGINS', 'GOOGLE_OAUTH_FRONTEND_URL', 'GOOGLE_OAUTH_REDIRECT_URI', 'PASSWORD_RESET_FRONTEND_URL', 'APP_PUBLIC_URL', 'OVERDRIVE_CLOUDFLARE_INGRESS')
$previousCookieEnvironment = @{}
foreach ($key in $cookieEnvironmentKeys) { $previousCookieEnvironment[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }
$localFrontendUrl = "http://127.0.0.1:$WebPort"
$localApiUrl = "http://127.0.0.1:$ApiPort"

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Command not found: $Name. Install it and add it to PATH."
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

function Read-EnvFile([string]$Path) {
  if (-not (Test-Path $Path)) { return }
  foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
    if ($line -match '^\s*#' -or $line -notmatch '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') { continue }
    $name = $Matches[1]
    $value = $Matches[2].Trim()
    if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    [Environment]::SetEnvironmentVariable($name, $value, 'Process')
  }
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
  if ($env:MYSQL_PASSWORD_FILE) { return $null }
  if ($env:MYSQL_PASSWORD) { return $env:MYSQL_PASSWORD }
  $passwordFile = Join-Path $repoRoot 'infra\secrets\mysql-app.txt'
  if (Test-Path -LiteralPath $passwordFile -PathType Leaf) {
    return [System.IO.File]::ReadAllText($passwordFile).TrimEnd("`r", "`n")
  }
  return Read-MySqlPassword
}

function Wait-ForApi([int]$Port, [int]$TimeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/healthz" -UseBasicParsing -TimeoutSec 3
      $state = $health.Content | ConvertFrom-Json
      if ($health.StatusCode -eq 200 -and $state.schemaVersion -eq "V4.2-S14") {
        if ($state.cookieSecurity.secure -ne $false -or $state.cookieSecurity.localHttp -ne $true) {
          throw '[Cookie] 現有 API 不是本機 HTTP 模式，請停止舊 API 後重新啟動。 Existing API is not in local HTTP mode; stop it and restart.'
        }
        return $health.Content
      }
    } catch { if ($_.Exception.Message -match '^\[Cookie\]') { throw } }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "API did not pass the database health check within $TimeoutSeconds seconds. Check the API terminal and stop any older API process."
}

function Wait-ForExecution([int]$Port, [int]$TimeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3
      if ($health.StatusCode -eq 200 -and ($health.Content | ConvertFrom-Json).schemaVersion -eq "V4.2-S14") { return $health.Content }
    } catch { }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "Execution API did not pass the health check within $TimeoutSeconds seconds. Check the execution API terminal and stop any older execution process."
}

$npmCommand = & (Join-Path $repoRoot 'scripts\resolve-npm.ps1')
Require-Command 'node'
if ($AnonymousDev) { throw 'S14 已移除資料庫匿名開發模式；請使用 /demo 範例白板。' }
New-Item -ItemType Directory -Force -Path (Join-Path $repoRoot '.tmp\dev') | Out-Null
Read-EnvFile (Join-Path $repoRoot '.env')
Read-EnvFile (Join-Path $repoRoot '.env.local')

# Only the loopback Vite ingress may supply the overwritten client-IP header.
if (!$env:AUTH_TRUSTED_PROXIES) { $env:AUTH_TRUSTED_PROXIES = '127.0.0.1,::1' }
$env:OVERDRIVE_CLOUDFLARE_INGRESS = '0'

try {
if (!$PSBoundParameters.ContainsKey('MySqlPort') -and $env:MYSQL_PORT) { $MySqlPort = $env:MYSQL_PORT }
if (($env:MYSQL_HOST -and $env:MYSQL_HOST -cne $MySqlHost) -or
    ($env:MYSQL_DATABASE -and $env:MYSQL_DATABASE -cne $MySqlDatabase) -or
    ($env:MYSQL_PORT -and $env:MYSQL_PORT -ne [string]$MySqlPort)) {
  [Console]::Error.WriteLine('[資料庫] .env、.env.local 或終端的連線目標與啟動參數不符。請先核對設定。')
  exit 1
}
if ($env:MYSQL_USER -and $env:MYSQL_USER -cne $MySqlUser) {
  $env:MYSQL_PASSWORD = $null
  $env:MYSQL_PASSWORD_FILE = $null
}
$env:MYSQL_HOST = $MySqlHost
$env:MYSQL_PORT = [string]$MySqlPort
$env:MYSQL_DATABASE = $MySqlDatabase
$env:MYSQL_USER = $MySqlUser
$executionMysqlPassword = Get-MySqlPassword
$env:MYSQL_PASSWORD = $executionMysqlPassword
& node (Join-Path $repoRoot 'scripts\database\startup-check.mjs') dev:local
if ($LASTEXITCODE -ne 0) { exit 1 }
$env:MYSQL_PASSWORD = $null

if ($AnonymousDev) {
  if ($env:NODE_ENV -eq 'production') { throw 'Anonymous development mode cannot run with NODE_ENV=production.' }
  $env:NODE_ENV = 'development'
  $env:OVERDRIVE_ANONYMOUS_DEV = '1'
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = "http://127.0.0.1:$WebPort,http://localhost:$WebPort"
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = ''
} else {
  $env:OVERDRIVE_ANONYMOUS_DEV = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = $null
}

if ($AnonymousDev -and (Test-Port '127.0.0.1' $ExecutionPort)) { throw 'Stop the running Execution API before enabling anonymous development mode.' }
$apiAlreadyRunning = Test-Port '127.0.0.1' $ApiPort
if ($AnonymousDev -and $apiAlreadyRunning) { throw 'Stop the running API before enabling anonymous development mode so the selected access mode is unambiguous.' }
if (-not $apiAlreadyRunning) {
  $env:NODE_ENV = 'development'
  $env:PORT = [string]$ApiPort
  $env:API_CORS_ORIGIN = "http://127.0.0.1:$WebPort,http://localhost:$WebPort"
  $env:OVERDRIVE_BOARD_ALLOWED_ORIGINS = "http://127.0.0.1:$WebPort,http://localhost:$WebPort"
  $env:MYSQL_PASSWORD = $executionMysqlPassword
  # Local mode must never inherit the ngrok OAuth callback from .env.
  # Register this exact localhost callback in Google Cloud Console as well.
  $env:GOOGLE_OAUTH_REDIRECT_URI = "$localApiUrl/auth/google/callback"
  $env:GOOGLE_OAUTH_FRONTEND_URL = $localFrontendUrl
  $env:GOOGLE_COOKIE_SECURE = 'false'
  $env:OVERDRIVE_CLOUDFLARE_INGRESS = '0'
  $env:PASSWORD_RESET_FRONTEND_URL = "$localFrontendUrl/reset-password"
  $env:APP_PUBLIC_URL = $localFrontendUrl

  Write-Host 'Starting API and checking the database connection...' -ForegroundColor Cyan
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', "$npmCommand run dev --workspace api"
  ) | Out-Null
  $apiHealth = Wait-ForApi $ApiPort
  $env:MYSQL_PASSWORD = $null
} else {
  $apiHealth = Wait-ForApi $ApiPort
  Write-Host 'API is already running; retaining its existing OAuth environment.' -ForegroundColor Yellow
  Write-Host 'Stop the existing API process before restarting local mode if its OAuth callback is not localhost.' -ForegroundColor Yellow
}

if (-not (Test-Port '127.0.0.1' $ExecutionPort)) {
  Write-Host 'Starting the workflow execution API...' -ForegroundColor Cyan
  $env:MYSQL_PASSWORD = $executionMysqlPassword
  $env:API_PORT = [string]$ExecutionPort
  $env:EXECUTION_ALLOWED_ORIGINS = "http://127.0.0.1:$WebPort,http://localhost:$WebPort"
  try {
    Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
      '-NoExit', '-Command', "$npmCommand run dev:execution"
    ) | Out-Null
  } finally {
    $env:MYSQL_PASSWORD = $null
    $executionMysqlPassword = $null
  }
  $executionHealth = Wait-ForExecution $ExecutionPort
} else {
  $executionHealth = Wait-ForExecution $ExecutionPort
  Write-Host 'Execution API is already running; skipping its startup.' -ForegroundColor Yellow
}

$env:VITE_COLLAB_WS_URL = '/collab'
$env:MYSQL_PASSWORD_FILE = $null
$env:VITE_API_BASE_URL = '/backend'
$env:OVERDRIVE_MAIN_API_PROXY_TARGET = "http://127.0.0.1:$ApiPort"
$env:OVERDRIVE_EXECUTION_API_PROXY_TARGET = "http://127.0.0.1:$ExecutionPort"
if (-not (Test-Port '127.0.0.1' $WebPort)) {
  Write-Host 'Starting the Vite frontend...' -ForegroundColor Cyan
  $env:PORT = $null
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', "$npmCommand run dev --workspace web -- --port $WebPort"
  ) | Out-Null
}

Write-Host ''
Write-Host 'Local mode started.' -ForegroundColor Green
Write-Host "Frontend:    http://127.0.0.1:$WebPort/"
Write-Host "WebSocket:   ws://127.0.0.1:$WebPort/collab"
Write-Host "API:         http://127.0.0.1:$ApiPort"
Write-Host "Execution:   http://127.0.0.1:$ExecutionPort"
Write-Host ("Database:    {0}:{1}/{2}" -f $MySqlHost, $MySqlPort, $MySqlDatabase)
Write-Host "Health check: $apiHealth"
Write-Host "Execution health: $executionHealth"
Write-Host 'Restart Vite after changing environment variables.' -ForegroundColor Yellow
} finally {
  $executionMysqlPassword = $null
  $env:OVERDRIVE_ANONYMOUS_DEV = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = $null
  $env:MYSQL_PASSWORD = $null
  $env:NODE_ENV = $previousNodeEnvironment
  foreach ($key in $cookieEnvironmentKeys) { [Environment]::SetEnvironmentVariable($key, $previousCookieEnvironment[$key], 'Process') }
}
