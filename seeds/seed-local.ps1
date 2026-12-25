param(
    [string]$PublicKeyPath = "$env:ProgramData\MySQL\MySQL Server 8.4\Data\public_key.pem"
)

$ErrorActionPreference = 'Stop'

$npmCommand = & (Join-Path $PSScriptRoot '..\scripts\resolve-npm.ps1')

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
        Write-Host 'Then return to your regular project terminal and run npm run db:seed:local again.'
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
    $confirmation = Read-Host 'Is this your personal development database, and may it receive test data? [y/N]'
    if ($confirmation.Trim() -notmatch '^(y|yes)$') { Write-Host 'Cancelled before writing.'; exit 0 }

    Write-Host 'First import: choose a test login password. Rerun: enter the ORIGINAL test login password; existing passwords will not change.'
    $env:SEED_TEST_PASSWORD = Read-Password 'Test login password (first import: 8-32 characters; rerun: original password)'
    $env:MYSQL_SEED_TARGET = 'local-dev'
    & $npmCommand run db:seed
    if ($LASTEXITCODE -ne 0) { throw 'Seed or its post-import check failed; data may already exist. Review the message above. Do not reset the database.' }
    & $npmCommand run db:seed:check
    if ($LASTEXITCODE -ne 0) { throw 'Seed check failed. Seed may already have committed.' }
} finally {
    Remove-Item Env:MYSQL_SEED_PASSWORD,Env:SEED_TEST_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}
