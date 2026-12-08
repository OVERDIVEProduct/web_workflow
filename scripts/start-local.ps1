[CmdletBinding()]
param(
  [int]$WebPort = 5173,
  [int]$CollabPort = 1234,
  [int]$ApiPort = 8787,
  [int]$ExecutionPort = 3001,
  [int]$MySqlPort = 3306,
  [string]$MySqlHost = '127.0.0.1',
  [string]$MySqlDatabase = 'overdrive',
  [string]$MySqlUser = 'overdrive_app'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$rootEnvPath = Join-Path $repoRoot '.env.local'
$webEnvPath = Join-Path $repoRoot 'apps\web\.env.local'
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

function Write-FrontendEnv([string]$WebSocketUrl, [string]$ApiUrl) {
  $generatedLines = @(
    "VITE_COLLAB_WS_URL=$WebSocketUrl"
    "VITE_API_BASE_URL=$ApiUrl"
  )
  $utf8WithoutBom = [System.Text.UTF8Encoding]::new($false)
  foreach ($path in @($rootEnvPath, $webEnvPath)) {
    $existingLines = if (Test-Path $path) {
      @(Get-Content $path | Where-Object { $_ -notmatch '^\s*VITE_(?:COLLAB_WS_URL|API_BASE_URL)=' })
    } else { @() }
    $content = (@($existingLines) + $generatedLines) -join [Environment]::NewLine
    [System.IO.File]::WriteAllText($path, $content + [Environment]::NewLine, $utf8WithoutBom)
  }
}

function Read-EnvFile([string]$Path) {
  if (-not (Test-Path $Path)) { return }
  foreach ($line in Get-Content $Path) {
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

function Wait-ForApi([int]$Port, [int]$TimeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/healthz" -UseBasicParsing -TimeoutSec 3
      if ($health.StatusCode -eq 200) { return $health.Content }
    } catch { }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "API did not pass the database health check within $TimeoutSeconds seconds. Check the API terminal."
}

function Wait-ForExecution([int]$Port, [int]$TimeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3
      if ($health.StatusCode -eq 200) { return $health.Content }
    } catch { }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "Execution API did not pass the health check within $TimeoutSeconds seconds. Check the execution API terminal."
}

Require-Command 'npm'
New-Item -ItemType Directory -Force -Path (Join-Path $repoRoot '.tmp\dev') | Out-Null
Read-EnvFile (Join-Path $repoRoot '.env')
Read-EnvFile (Join-Path $repoRoot '.env.local')
Write-FrontendEnv -WebSocketUrl "ws://localhost:$CollabPort" -ApiUrl "http://127.0.0.1:$ApiPort"

if (-not (Test-Port $MySqlHost $MySqlPort)) {
  throw "MySQL is not listening on ${MySqlHost}:$MySqlPort. Start the MySQL Server first."
}

$apiAlreadyRunning = Test-Port '127.0.0.1' $ApiPort
if (-not $apiAlreadyRunning) {
  $env:MYSQL_HOST = $MySqlHost
  $env:MYSQL_PORT = [string]$MySqlPort
  $env:MYSQL_DATABASE = $MySqlDatabase
  $env:MYSQL_USER = $MySqlUser
  $env:PORT = [string]$ApiPort
  $env:API_CORS_ORIGIN = '*'
  # Local mode must never inherit the ngrok OAuth callback from .env.
  # Register this exact localhost callback in Google Cloud Console as well.
  $env:GOOGLE_OAUTH_REDIRECT_URI = "$localApiUrl/auth/google/callback"
  $env:GOOGLE_OAUTH_FRONTEND_URL = $localFrontendUrl
  $env:MYSQL_PASSWORD = Read-MySqlPassword

  Write-Host 'Starting API and checking the database connection...' -ForegroundColor Cyan
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', 'npm run dev --workspace api'
  ) | Out-Null
  $apiHealth = Wait-ForApi $ApiPort
  $env:MYSQL_PASSWORD = $null
} else {
  $apiHealth = Wait-ForApi $ApiPort
  Write-Host 'API is already running; skipping the MySQL password prompt and retaining its existing OAuth environment.' -ForegroundColor Yellow
  Write-Host 'Stop the existing API process before restarting local mode if its OAuth callback is not localhost.' -ForegroundColor Yellow
}

if (-not (Test-Port '127.0.0.1' $ExecutionPort)) {
  Write-Host 'Starting the workflow execution API...' -ForegroundColor Cyan
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', ("`$env:API_PORT = {0}; npm run dev:execution" -f $ExecutionPort)
  ) | Out-Null
  $executionHealth = Wait-ForExecution $ExecutionPort
} else {
  $executionHealth = Wait-ForExecution $ExecutionPort
  Write-Host 'Execution API is already running; skipping its startup.' -ForegroundColor Yellow
}

if (-not (Test-Port 'localhost' $CollabPort)) {
  Write-Host 'Starting the WebSocket collaboration service...' -ForegroundColor Cyan
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', ("`$env:PORT = {0}; npm run dev:collab" -f $CollabPort)
  ) | Out-Null
  Wait-ForPort 'localhost' $CollabPort
}

if (-not (Test-Port '127.0.0.1' $WebPort)) {
  Write-Host 'Starting the Vite frontend...' -ForegroundColor Cyan
  $env:PORT = $null
  Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoExit', '-Command', 'npm run dev'
  ) | Out-Null
}

Write-Host ''
Write-Host 'Local mode started.' -ForegroundColor Green
Write-Host "Frontend:    http://127.0.0.1:$WebPort/"
Write-Host "WebSocket:   ws://localhost:$CollabPort"
Write-Host "API:         http://127.0.0.1:$ApiPort"
Write-Host "Execution:   http://127.0.0.1:$ExecutionPort"
Write-Host ("Database:    {0}:{1}/{2}" -f $MySqlHost, $MySqlPort, $MySqlDatabase)
Write-Host "Health check: $apiHealth"
Write-Host "Execution health: $executionHealth"
Write-Host 'Restart Vite after changing environment variables.' -ForegroundColor Yellow
