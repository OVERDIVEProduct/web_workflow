param(
    [string]$PublicKeyPath = "$env:ProgramData\MySQL\MySQL Server 8.4\Data\public_key.pem",
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$seedCommand = 'db:seed:local'
if ($CheckOnly) {
    $seedCommand += ' -- -CheckOnly'
    Write-Host '請選擇要唯讀檢查的測試資料 / Check test data (read only)'
} else {
    Write-Host '請選擇要匯入的測試資料 / Import test data'
}
Write-Host '1. 一般開發測試資料（5 個帳號、10 張白板，含 S26 權限練習）'
Write-Host '   Development (5 accounts, 10 boards, including S26 permissions)'
Write-Host '2. Demo 展示資料（5 個帳號、4 個團隊、8 個專案、28 張白板）'
Write-Host '   Demo (5 accounts, 4 teams, 8 projects, 28 boards)'
if ($CheckOnly) { Write-Host '3. 全部檢查（10 個帳號、38 張白板） / Check both (10 accounts, 38 boards)' }
else { Write-Host '3. 全部匯入（10 個帳號、38 張白板） / Import both (10 accounts, 38 boards)' }
Write-Host '0. 取消 / Cancel'

do {
    $choice = ([string](Read-Host '請輸入選項 / Select 1, 2, 3 or 0')).Trim()
    if (!$choice -or $choice -eq '0') { Write-Host '已取消 / Cancelled'; exit 0 }
    if ($choice -notin '1','2','3') { Write-Host '選項無效，請重新輸入 / Invalid choice, try again' }
} until ($choice -in '1','2','3')

$modes = if ($CheckOnly) {
    @{ '1' = 'check'; '2' = 'demo-check'; '3' = 'all-check' }
} else {
    @{ '1' = 'seed'; '2' = 'demo'; '3' = 'all' }
}
$mode = $modes[$choice]
if (!$CheckOnly -and $choice -in '1','3') {
    Write-Host '舊版一般資料會補上 S26 練習，重跑不重設權限或邀請。 / Adds S26 to older development fixtures without resetting permissions or invitations.'
}
if (!$CheckOnly -and $choice -in '2','3') {
    Write-Host '升級保留原有白板與權限。舊五人三團隊版請另用全新開發庫。 / Upgrades preserve existing boards and permissions. The old five-account, three-team edition requires a separate fresh database.'
}
if ($choice -eq '3') {
    Write-Host '兩組共用一個測試密碼。舊密碼不同時請分開操作。 / Use separate options if the two passwords differ.'
}

function Read-Password([string]$Prompt) {
    $secret = Read-Host -Prompt $Prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $secret.Dispose()
    }
}

function Test-PublicKey([string]$Path) {
    try { (Get-Content -LiteralPath $Path -Raw -ErrorAction Stop).Trim() -match '\A-----BEGIN (?:RSA )?PUBLIC KEY-----' }
    catch { $false }
}

function Copy-SystemPublicKey([string]$Source, [string]$Destination) {
    $directory = Split-Path -Parent $Destination
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
    $staging = Join-Path $directory ('s14-key-' + [guid]::NewGuid().ToString('N') + '.pem')
    $sourceLiteral = $Source.Replace("'", "''")
    $stagingLiteral = $staging.Replace("'", "''")
    $command = @"
`$ErrorActionPreference = 'Stop'
try { `$pem = [IO.File]::ReadAllText('$sourceLiteral').Trim() } catch { exit 11 }
`$isPublic = `$pem.StartsWith('-----BEGIN PUBLIC KEY-----') -or `$pem.StartsWith('-----BEGIN RSA PUBLIC KEY-----')
if (`$pem.Length -gt 16384 -or !`$isPublic -or `$pem.Contains('PRIVATE KEY-----')) { exit 12 }
`$key = [Text.Encoding]::ASCII.GetBytes(`$pem + [Environment]::NewLine)
try {
    `$file = [IO.File]::Open('$stagingLiteral', [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try { `$file.Write(`$key, 0, `$key.Length) } finally { `$file.Dispose() }
} catch { exit 13 }
exit 0
"@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
    try {
        $process = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile', '-NonInteractive', '-EncodedCommand', $encoded -Wait -PassThru
        if ($process.ExitCode -ne 0) {
            $reason = switch ($process.ExitCode) {
                11 { 'Administrator process could not read the source public key.' }
                12 { 'Source file is not a supported public-key PEM.' }
                13 { 'Administrator process could not write to the project .tmp directory.' }
                default { "Administrator process exited with code $($process.ExitCode)." }
            }
            Write-Host $reason
            return $false
        }
        if (!(Test-PublicKey $staging)) {
            Write-Host 'The regular terminal could not read the copied public key.'
            return $false
        }
        Move-Item -LiteralPath $staging -Destination $Destination -ErrorAction Stop
        return $true
    } catch {
        Write-Host 'Administrator approval was cancelled or the public key could not be copied.'
        return $false
    } finally {
        Remove-Item -LiteralPath $staging -ErrorAction SilentlyContinue
    }
}

Push-Location (Join-Path $PSScriptRoot '..')
try {
    $cachedKey = Join-Path (Get-Location) '.tmp/s14-seed-public-key.pem'
    $useDefaultKey = !$PSBoundParameters.ContainsKey('PublicKeyPath')
    if ($useDefaultKey -and (Test-PublicKey $cachedKey)) {
        $PublicKeyPath = $cachedKey
    }
    if ($useDefaultKey -and !(Test-PublicKey $PublicKeyPath)) {
        $approval = Read-Host 'The MySQL public key cannot be read. Allow a one-time Administrator prompt to copy it? [y/N]'
        if ($approval -match '^[Yy]$' -and (Copy-SystemPublicKey $PublicKeyPath $cachedKey)) {
            $PublicKeyPath = $cachedKey
        }
    }
    if (!(Test-PublicKey $PublicKeyPath)) {
        $source = $PublicKeyPath.Replace("'", "''")
        $destination = $cachedKey.Replace("'", "''")
        $directory = (Split-Path -Parent $cachedKey).Replace("'", "''")
        Write-Host 'Cannot read the MySQL public key. If this is the correct instance key, run these commands once in an Administrator PowerShell:'
        Write-Host "New-Item -ItemType Directory -Force -Path '$directory' | Out-Null"
        Write-Host "Copy-Item -LiteralPath '$source' -Destination '$destination'"
        Write-Host "Then return to your regular project terminal and run npm run $seedCommand again."
        exit 1
    }
    $key = Get-Item -LiteralPath $PublicKeyPath

    $env:MYSQL_SEED_HOST = '127.0.0.1'
    $env:MYSQL_SEED_PORT = '3306'
    $env:MYSQL_SEED_DATABASE = 'overdrive'
    $env:MYSQL_SEED_SERVER_PUBLIC_KEY_PATH = $key.FullName
    $localCredentials = & node seeds/seed-local-preflight.mjs --credentials
    if ($LASTEXITCODE -ne 0) { throw 'Could not read local MySQL settings.' }
    if ($localCredentials) {
        $credentials = $localCredentials | ConvertFrom-Json
        $env:MYSQL_SEED_USER = $credentials.user
        $env:MYSQL_SEED_PASSWORD = $credentials.password
        Remove-Variable localCredentials, credentials
        Write-Host 'Using local MySQL credentials from .env.'
    } else {
        $env:MYSQL_SEED_USER = (Read-Host 'Local MySQL user').Trim()
        if (!$env:MYSQL_SEED_USER) { throw 'MySQL user is required.' }
        $env:MYSQL_SEED_PASSWORD = Read-Password 'Local MySQL password'
    }

    $env:MYSQL_SEED_SERVER_UUID = & node seeds/seed-local-preflight.mjs
    if ($LASTEXITCODE -ne 0 -or $env:MYSQL_SEED_SERVER_UUID -notmatch '^[0-9a-f-]{36}$') { throw 'Read-only S14 verification failed.' }
    Write-Host "S14 verified: overdrive on 127.0.0.1:3306 ($env:MYSQL_SEED_SERVER_UUID)"
    $question = if ($CheckOnly) {
        '確認為個人開發庫並唯讀檢查？ / Check your personal development database (read only)? [y/N]'
    } else {
        '確認為個人開發庫並匯入所選資料？ / Import into your personal development database? [y/N]'
    }
    $confirmation = Read-Host $question
    if (([string]$confirmation).Trim() -notmatch '^(y|yes)$') { Write-Host '已取消 / Cancelled'; exit 0 }

    if ($CheckOnly) {
        Write-Host '請輸入原本的測試登入密碼。 / Enter the original test login password.'
    } else {
        Write-Host '首次匯入請設定測試登入密碼，重跑請輸入原密碼。既有密碼不會變更。 / Choose a test login password on first import. Reuse the original password on repeat. Existing passwords will not change.'
    }
    $env:SEED_TEST_PASSWORD = Read-Password '測試登入密碼（8～32 字，含大小寫及數字） / Test login password (8-32 characters, uppercase, lowercase and digits)'
    if (!$env:SEED_TEST_PASSWORD) { throw '請輸入測試密碼 / Test password required.' }
    $env:MYSQL_SEED_TARGET = 'local-dev'
    & node seeds/seed.js $mode
    if ($LASTEXITCODE -ne 0) { throw '測試資料驗證失敗，請檢查上方訊息，勿重設資料庫。 / Verification failed. Do not reset your database.' }
    if ($CheckOnly) { Write-Host '唯讀檢查通過 / Read-only check passed.' }
    else { Write-Host '匯入及檢查完成 / Import and verification complete.' }
} finally {
    Remove-Item Env:MYSQL_SEED_PASSWORD,Env:SEED_TEST_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}
