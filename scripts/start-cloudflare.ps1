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
  [switch]$WatchBackend,
  [ValidateRange(1,600)][int]$PublicTimeoutSeconds = 90,
  [ValidateRange(1,600)][int]$TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
trap {
  # Keep actionable launcher errors readable in npm without a PowerShell stack dump.
  if ($_.Exception.Message -match '^\[') {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
  }
  break
}
$previousNodeEnvironment = $env:NODE_ENV
$cookieEnvironmentKeys = @('GOOGLE_COOKIE_SECURE', 'API_CORS_ORIGIN', 'GOOGLE_OAUTH_FRONTEND_URL', 'GOOGLE_OAUTH_REDIRECT_URI', 'PASSWORD_RESET_FRONTEND_URL', 'APP_PUBLIC_URL', 'OVERDRIVE_BOARD_ALLOWED_ORIGINS', 'OVERDRIVE_CLOUDFLARE_INGRESS', 'OVERDRIVE_STARTUP_PROBE_TOKEN', 'OVERDRIVE_STARTUP_PROBE_TTL_MS', 'OVERDRIVE_CONNECTION_DIAGNOSTICS', 'OVERDRIVE_CONNECTION_LOG_DIR', 'VITE_COLLAB_DIAGNOSTICS', 'VITE_CONNECTION_DIAGNOSTICS')
$previousCookieEnvironment = @{}
foreach ($key in $cookieEnvironmentKeys) { $previousCookieEnvironment[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }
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
    throw "[工具] 找不到 $Name。請安裝後加入 PATH，重新開啟終端。"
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

function Stop-PreviousCloudflareSession([switch]$FailedStartup) {
  if (!(Test-Path -LiteralPath $processStatePath -PathType Leaf)) { return }
  $json = Get-Content -LiteralPath $processStatePath -Raw
  if ($json -match '^\s*\[\s*\]\s*$') {
    Remove-Item -LiteralPath $processStatePath
    return
  }
  # Windows PowerShell 5.1 emits the entire JSON array as one pipeline item.
  try { $previous = $json | ConvertFrom-Json -ErrorAction Stop }
  catch { throw '[程序清理] processes.json 格式錯誤。請先核對 .tmp/quick-tunnel 的程序紀錄，避免誤關其他服務。' }
  if ($null -eq $previous) { throw '[程序清理] processes.json 沒有有效紀錄。請檢查檔案內容。' }
  foreach ($record in $previous) {
    if ($record.name -notin @('powershell', 'cloudflared') -or $record.pid -notmatch '^\d+$') {
      throw '[程序清理] Unexpected process record. 請先核對 .tmp/quick-tunnel/processes.json 的 PID、名稱與啟動時間。'
    }
    $process = Get-Process -Id ([int]$record.pid) -ErrorAction SilentlyContinue
    if (!$process -or $process.ProcessName -ne $record.name -or
        $process.StartTime.ToUniversalTime().ToString('o') -ne $record.startTime) { continue }
    $cleanupScope = if ($FailedStartup) { 'failed-startup' } else { 'previous' }
    Write-Host "Stopping $cleanupScope $($record.name) process (PID $($process.Id))..."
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
  throw "[前端] ${HostName}:$Port 在 $TimeoutSeconds 秒內未就緒。請查看 .tmp/quick-tunnel/web-server.log。"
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

function Get-MySqlPassword([bool]$UseEnvPort) {
  $envFile = Join-Path $repoRoot '.env'
  if (Test-Path -LiteralPath $envFile -PathType Leaf) {
    # Both API services and the read-only check load .env directly. Only return
    # a port and a presence flag to PowerShell, never the password.
    $readSettings = @'
const { readFileSync } = require('node:fs');
const { parseEnv } = require('node:util');
try {
  const config = parseEnv(readFileSync(process.argv[1], 'utf8'));
  const port = Number(config.MYSQL_PORT || 3306);
  const configured = (config.MYSQL_USER ?? 'overdrive_app') === process.env.MYSQL_USER &&
    Boolean(config.MYSQL_PASSWORD || config.MYSQL_PASSWORD_FILE);
  process.stdout.write(JSON.stringify({port, configured}));
} catch {
  process.exitCode = 1;
}
'@
    $value = & node -e $readSettings $envFile
    if ($LASTEXITCODE -ne 0) { throw '[資料庫] 請確認專案 .env 的讀取權限與格式。' }
    $settings = $value | ConvertFrom-Json
    if ($UseEnvPort -and $settings.port -ge 1024 -and $settings.port -le 65535) {
      $script:MySqlPort = [int]$settings.port
      $env:MYSQL_PORT = [string]$settings.port
    }
    if ($settings.configured) { return $null }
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
      $state = $health.Content | ConvertFrom-Json
      if ($health.StatusCode -eq 200 -and $state.schemaVersion -eq "V4.2-S14") {
        if ($state.cookieSecurity.secure -ne $true) { throw '[Cookie] 公開 HTTPS API 未啟用 Secure Cookie。 Public HTTPS API requires Secure cookies.' }
        return $health.Content
      }
    } catch { if ($_.Exception.Message -match '^\[Cookie\]') { throw } }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "[主 API] 連接埠 $Port 在 $Timeout 秒內未通過 /healthz。請查看 API 視窗，核對 .env 的 MySQL 設定與 S14 版本。"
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
  throw "[執行服務] 連接埠 $Port 在 $Timeout 秒內未通過 /health。請查看執行服務視窗與資料庫連線狀態。"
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
        throw "[通道] 取得網址後 cloudflared 意外結束，代碼 $($TunnelProcess.ExitCode)。請查看 .tmp/quick-tunnel 日誌。"
      }
      return $match.Value
    }
    if ($content -match 'status(?:=|\s+)429|HTTP(?:/[0-9.]+)?\s+429|Too Many Requests') {
      throw '[通道] Cloudflare 限流 (429)，請稍後再試，避免連續重啟。'
    }
    if ($TunnelProcess.HasExited) {
      throw "[通道] cloudflared 未取得網址就結束，代碼 $($TunnelProcess.ExitCode)。請查看 .tmp/quick-tunnel 日誌。"
    }
    Start-Sleep -Milliseconds 500
  }
  throw "[通道] $Timeout 秒內未取得網址，請檢查網路與 .tmp/quick-tunnel 日誌。"
}

function Wait-PublicEndpoint([string]$Url, [System.Diagnostics.Process]$Tunnel, [int]$Timeout) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $last = ''
  do {
    if ($Tunnel.HasExited) { throw "[HTTPS] cloudflared 已結束，代碼 $($Tunnel.ExitCode)。請查看 .tmp/quick-tunnel 日誌。" }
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
    if ($reason -eq 'HTTP 429') { throw '[HTTPS] Cloudflare 限流 (429)，請稍後再試，避免連續重啟。' }
    $detail = "$path ($reason)"
    if ($detail -ne $last) { Write-Host "Waiting for public HTTPS $detail"; $last = $detail }
    Start-Sleep -Milliseconds 1500
  } while ($clock.Elapsed.TotalSeconds -lt $Timeout)
  $hint = switch -Regex ($last) {
    'DNS|NameResolution' { "請執行 Resolve-DnsName $(([uri]$Url).Host) 檢查新網址是否已生效。"; break }
    'TrustFailure|SecureChannel' { '請檢查系統時間、憑證信任和 HTTPS 代理。'; break }
    'HTTP 5' { '請確認 cloudflared 能連到 Vite，並檢查 .tmp/quick-tunnel 日誌。'; break }
    '/backend/' { '請檢查 Vite 的 /backend 代理與主 API 健康狀態。'; break }
    default { '請檢查網路、首頁及 .tmp/quick-tunnel 日誌。' }
  }
  throw "[HTTPS] $Timeout 秒內未就緒，最後檢查 $last。$hint"
}

function Test-TunnelSocket([string]$Url) {
  $result = & node --use-system-ca (Join-Path $repoRoot 'scripts/cloudflare-wss.mjs') $Url
  if ($LASTEXITCODE -eq 0 -and $result -eq 'PONG') { return 'PONG' }
  if (!$result -or $result -eq 'PONG') { return 'PROBE_ERROR' }
  return $result
}

function Wait-PublicSocket([string]$Url, [System.Diagnostics.Process]$Tunnel) {
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    if ($Tunnel.HasExited) { throw '[WSS] cloudflared 已停止，請查看 .tmp/quick-tunnel 日誌。' }
    $result = Test-TunnelSocket $Url
    switch -Regex ($result) {
      '^PONG$' { Write-Host '[WSS] 啟動健康檢查握手與 Ping/Pong 通過。'; return }
      '^HTTP_429$' { throw '[WSS] Cloudflare 限流 (429)，請稍後再試。' }
      '^HTTP_40[13]$' { throw "[WSS] $result 啟動探測遭拒。請核對本次 Origin、探測識別碼及有效期限；這不是白板登入檢查。" }
      '^HTTP_(200|3\d\d|404)$' { throw "[WSS] $result 請檢查 /api/health/ws 代理與執行服務是否已啟用本次探測。" }
      '^PROBE_TOKEN_MISSING$' { throw '[WSS] PROBE_TOKEN_MISSING 啟動探測識別碼缺少或格式無效，請重新執行完整啟動流程。' }
      'CERT|TLS|SSL' { throw "[WSS] $result 請檢查憑證信任及網路代理。" }
      'PROBE_ERROR' { throw '[WSS] 檢查工具無法執行。請核對 Node.js 版本與專案依賴。' }
    }
    if ($attempt -lt 3) { Write-Host "[WSS] $result，準備重試 ($attempt/3)"; Start-Sleep -Milliseconds 1000 }
  }
  throw "[WSS] HTTPS 已通過，通知通道仍失敗 ($result)。請檢查執行服務與代理的 WebSocket 連線。"
}

if (!$StopOnly) {
  $npmCommand = & (Join-Path $repoRoot 'scripts\resolve-npm.ps1')
  Require-Command 'node'
}
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
# Prevent simultaneous launchers from stopping a session that is still starting.
try {
  $startupLock = [System.IO.File]::Open((Join-Path $logDir 'startup.lock'), 'OpenOrCreate', 'Write', 'None')
} catch [System.IO.IOException] {
  throw '[啟動鎖] 無法開啟 .tmp/quick-tunnel/startup.lock。請確認另一個啟動或關閉指令是否仍在執行。'
}
$ready = $false
try {
if (!$StopOnly) {
  $env:MYSQL_HOST = $MySqlHost
  $env:MYSQL_PORT = [string]$MySqlPort
  $env:MYSQL_DATABASE = $MySqlDatabase
  $env:MYSQL_USER = $MySqlUser
  $databasePasswordFile = $env:MYSQL_PASSWORD_FILE
  if (!$databasePasswordFile) { $databasePassword = Get-MySqlPassword (!$PSBoundParameters.ContainsKey('MySqlPort')) }
  try {
    $env:MYSQL_PASSWORD = $databasePassword
    & node (Join-Path $repoRoot 'scripts\database\startup-check.mjs') dev:cloudflare
    if ($LASTEXITCODE -ne 0) { exit 1 }
  } finally {
    $env:MYSQL_PASSWORD = $null
    $env:MYSQL_PASSWORD_FILE = $null
  }
  Require-Command 'cloudflared'
}
Stop-PreviousCloudflareSession
if ($StopOnly) { Write-Host 'Project Cloudflare session stopped.'; return }
if (!$env:AUTH_TRUSTED_PROXIES) { $env:AUTH_TRUSTED_PROXIES = '127.0.0.1,::1' }
$env:OVERDRIVE_CLOUDFLARE_INGRESS = '1'
$env:OVERDRIVE_CONNECTION_DIAGNOSTICS = '1'
$env:OVERDRIVE_CONNECTION_LOG_DIR = $logDir
$env:VITE_CONNECTION_DIAGNOSTICS = '1'
$backendWatchArgument = ''
if ($WatchBackend) {
  $backendWatchArgument = ' -- --watch'
  Write-Host '[後端] 已啟用檔案監看；程式重新啟動時會短暫斷線。' -ForegroundColor Yellow
} else {
  Write-Host '[後端] 使用穩定模式；修改後端程式後請手動重新執行 npm run dev:cloudflare。' -ForegroundColor Cyan
}
foreach ($service in @(
  @{ Name = '主 API'; Port = $ApiPort },
  @{ Name = '執行服務'; Port = $ExecutionPort },
  @{ Name = 'Vite'; Port = $WebPort }
)) {
  if (Test-Port '127.0.0.1' $service.Port) {
    throw "[$($service.Name)] 連接埠 $($service.Port) 已占用。請用 Get-NetTCPConnection -LocalPort $($service.Port) 檢查 OwningProcess，確認用途後再停止對應服務。"
  }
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

$env:VITE_COLLAB_WS_URL = '/collab'
$env:VITE_API_BASE_URL = '/backend'
$env:OVERDRIVE_MAIN_API_PROXY_TARGET = "http://127.0.0.1:$ApiPort"
$env:OVERDRIVE_EXECUTION_API_PROXY_TARGET = "http://127.0.0.1:$ExecutionPort"

  Write-Host 'Starting the Vite frontend...' -ForegroundColor Cyan
  $env:PORT = $null
  $viteProcess = Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
    '-NoProfile', '-Command', ("$npmCommand run dev --workspace web -- --port {0} *>&1 | Tee-Object -FilePath '{1}'" -f $WebPort, $webServerLog.Replace("'", "''"))
  ) -WindowStyle Normal -PassThru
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
$env:PORT = [string]$ApiPort
$env:API_CORS_ORIGIN = $webUrl
$env:GOOGLE_COOKIE_SECURE = 'true'
$env:OVERDRIVE_BOARD_ALLOWED_ORIGINS = $webUrl
$env:GOOGLE_OAUTH_FRONTEND_URL = $webUrl
$env:GOOGLE_OAUTH_REDIRECT_URI = "$apiUrl/auth/google/callback"
$env:PASSWORD_RESET_FRONTEND_URL = "$webUrl/reset-password"
$env:APP_PUBLIC_URL = $webUrl
$env:MYSQL_PASSWORD_FILE = $databasePasswordFile
$env:MYSQL_PASSWORD = $databasePassword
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
  '-NoProfile', '-Command', "$npmCommand run dev:api:stable$backendWatchArgument"
) -WindowStyle Normal -PassThru
Save-StartedProcess $apiProcess
$apiHealth = Wait-ForApi $ApiPort $TimeoutSeconds
$env:API_PORT = [string]$ExecutionPort
$env:EXECUTION_ALLOWED_ORIGINS = $webUrl
# Ephemeral transport capability: inherited by execution + probe only, never saved/logged.
$startupProbeBytes = New-Object byte[] 32
$startupProbeRandom = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $startupProbeRandom.GetBytes($startupProbeBytes) } finally { $startupProbeRandom.Dispose() }
$env:OVERDRIVE_STARTUP_PROBE_TOKEN = ([BitConverter]::ToString($startupProbeBytes)).Replace('-', '').ToLowerInvariant()
[Array]::Clear($startupProbeBytes, 0, $startupProbeBytes.Length)
$env:OVERDRIVE_STARTUP_PROBE_TTL_MS = [string](($PublicTimeoutSeconds + 45) * 1000)
Write-Host 'Starting the workflow execution API...' -ForegroundColor Cyan
$executionProcess = Start-Process powershell -WorkingDirectory $repoRoot -ArgumentList @(
  '-NoProfile', '-Command', "$npmCommand run dev:execution:stable$backendWatchArgument"
) -WindowStyle Normal -PassThru
Save-StartedProcess $executionProcess
$executionHealth = Wait-ForExecution $ExecutionPort $TimeoutSeconds
} finally {
  $env:MYSQL_PASSWORD = $null
  $env:MYSQL_PASSWORD_FILE = $null
  $databasePassword = $null
  $env:OVERDRIVE_ANONYMOUS_DEV = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS = $null
  $env:OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS = $null
  $env:NODE_ENV = $previousNodeEnvironment
}

Wait-PublicEndpoint $webUrl $tunnelProcess $PublicTimeoutSeconds
Write-Host '[HTTPS] 首頁與主 API 健康檢查通過。'
Wait-PublicSocket $webUrl $tunnelProcess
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
Write-Host "Tunnel PID:  $($tunnelProcess.Id) (stop all project services with npm run stop:cloudflare)"
Write-Host 'Keep the Vite, API, execution API, and cloudflared processes running.' -ForegroundColor Yellow
} finally {
  try {
    if (!$ready -and $startedProcesses.Count -gt 0) {
      Write-Host '[啟動清理] 檢查尚未通過，正在停止本次啟動的服務。' -ForegroundColor Yellow
      Stop-PreviousCloudflareSession -FailedStartup
    }
  } finally {
    foreach ($key in $cookieEnvironmentKeys) { [Environment]::SetEnvironmentVariable($key, $previousCookieEnvironment[$key], 'Process') }
    $env:NODE_ENV = $previousNodeEnvironment
    $startupLock.Dispose()
  }
}
