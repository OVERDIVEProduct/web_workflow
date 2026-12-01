param(
  [int]$WebPort = 5173,
  [int]$CollabPort = 1234,
  [int]$ApiPort = 8787,
  [int]$TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$rootEnvPath = Join-Path $repoRoot '.env.local'
$webEnvPath = Join-Path $repoRoot 'apps\web\.env.local'
$logDir = Join-Path $repoRoot '.tmp\quick-tunnel'
$userCloudflaredDir = Join-Path $env:USERPROFILE 'bin'
$userCloudflaredExe = Join-Path $userCloudflaredDir 'cloudflared.exe'
if (Test-Path $userCloudflaredExe) {
  # Support terminals opened before cloudflared was added to the user PATH.
  $env:Path = "$userCloudflaredDir;$env:Path"
}

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Command not found: $Name. Install it and add it to PATH."
  }
}

function Wait-ForTunnelUrl([string]$LogPath, [int]$Timeout) {
  $deadline = (Get-Date).AddSeconds($Timeout)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $LogPath) {
      $content = Get-Content $LogPath -Raw -ErrorAction SilentlyContinue
      if ($content) {
        $match = [regex]::Match($content, 'https://[a-z0-9-]+\.trycloudflare\.com')
        if ($match.Success) { return $match.Value }
      }
    }
    Start-Sleep -Milliseconds 500
  }
  throw "No Quick Tunnel URL found within $Timeout seconds. Check the cloudflared output."
}

Require-Command 'cloudflared'
Require-Command 'npm'

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$collabServerLog = Join-Path $logDir 'collaboration-server.log'
$collabTunnelLog = Join-Path $logDir 'collaboration-tunnel.log'
$apiTunnelLog = Join-Path $logDir 'api-tunnel.log'
$webServerLog = Join-Path $logDir 'web-server.log'
$webTunnelLog = Join-Path $logDir 'web-tunnel.log'
Remove-Item $collabServerLog, $collabTunnelLog, $apiTunnelLog, $webServerLog, $webTunnelLog -Force -ErrorAction SilentlyContinue

try {
  Invoke-WebRequest -Uri "http://127.0.0.1:$ApiPort/healthz" -UseBasicParsing -TimeoutSec 5 | Out-Null
} catch {
  throw "API is not running at http://127.0.0.1:$ApiPort. Start the API first with npm run dev:api."
}

Write-Host 'Starting local Yjs WebSocket server...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "npm run dev:collab *>&1 | Tee-Object -FilePath '$collabServerLog'"
) | Out-Null

Write-Host 'Starting WebSocket Quick Tunnel...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "cloudflared tunnel --url http://localhost:$CollabPort *>&1 | Tee-Object -FilePath '$collabTunnelLog'"
) | Out-Null

$collabUrl = Wait-ForTunnelUrl -LogPath $collabTunnelLog -Timeout $TimeoutSeconds
$wsUrl = $collabUrl -replace '^https://', 'wss://'

Write-Host 'Starting API Quick Tunnel...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "cloudflared tunnel --url http://localhost:$ApiPort *>&1 | Tee-Object -FilePath '$apiTunnelLog'"
) | Out-Null
$apiUrl = Wait-ForTunnelUrl -LogPath $apiTunnelLog -Timeout $TimeoutSeconds
$envContent = "VITE_COLLAB_WS_URL=$wsUrl`r`nVITE_API_BASE_URL=$apiUrl`r`n"
# npm workspaces can launch Vite from either the workspace or repository root.
# Write both locations so the public frontend never falls back to localhost.
$utf8WithoutBom = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText($rootEnvPath, $envContent, $utf8WithoutBom)
[System.IO.File]::WriteAllText($webEnvPath, $envContent, $utf8WithoutBom)
Write-Host "WebSocket URL: $wsUrl" -ForegroundColor Green
Write-Host "API URL: $apiUrl" -ForegroundColor Green

Write-Host 'Starting Vite frontend...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "npm run dev *>&1 | Tee-Object -FilePath '$webServerLog'"
) | Out-Null

Start-Sleep -Seconds 2
Write-Host 'Starting frontend Quick Tunnel...' -ForegroundColor Cyan
Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoExit', '-Command', "cloudflared tunnel --url http://localhost:$WebPort *>&1 | Tee-Object -FilePath '$webTunnelLog'"
) | Out-Null

$webUrl = Wait-ForTunnelUrl -LogPath $webTunnelLog -Timeout $TimeoutSeconds
Write-Host ''
Write-Host 'Quick Tunnels are running.' -ForegroundColor Green
Write-Host "Frontend URL: $webUrl/workflows/demo" -ForegroundColor Green
Write-Host "WebSocket URL: $wsUrl" -ForegroundColor Green
Write-Host "API URL: $apiUrl" -ForegroundColor Green
Write-Host ''
Write-Host 'Keep all cloudflared, Vite, and WebSocket windows open. External access stops when they close.' -ForegroundColor Yellow
