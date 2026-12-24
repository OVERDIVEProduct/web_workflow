param([switch]$Ngrok)

$ErrorActionPreference = 'Stop'
$composeFile = Join-Path $PSScriptRoot 'compose.yaml'
$composeArgs = @('-f', $composeFile)
if (!$Ngrok) { $composeArgs += @('-f', (Join-Path $PSScriptRoot 'compose.local.yaml')) }
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env'
if (Test-Path -LiteralPath $envFile -PathType Leaf) {
    $composeArgs += @('--env-file', $envFile)
}
$secretsDir = Join-Path $PSScriptRoot 'secrets'
$secretPaths = @(
    (Join-Path $secretsDir 'mysql-app.txt'),
    (Join-Path $secretsDir 'mysql-root.txt')
)

if ($Ngrok) {
    foreach ($name in @('ngrok-authtoken.txt', 'ngrok-endpoint.yaml')) {
        $path = Join-Path $secretsDir $name
        if (!(Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -eq 0) {
            throw "Set up $path before using -Ngrok."
        }
    }
    $composeArgs += @('--profile', 'ngrok')
}

$engineType = docker info --format '{{.OSType}}'
if ($LASTEXITCODE -ne 0 -or $engineType -ne 'linux') {
    throw 'Start Docker Desktop with Linux containers and try again.'
}

$config = docker compose @composeArgs config --format json
if ($LASTEXITCODE -ne 0) { throw 'Could not read the OVERDRIVE Compose configuration.' }
$databaseVolume = (($config -join [Environment]::NewLine) | ConvertFrom-Json).volumes.'mysql-data'.name
if (!$databaseVolume) { throw 'Could not determine the MySQL volume name.' }

$volumes = docker volume ls --format '{{.Name}}'
if ($LASTEXITCODE -ne 0) { throw 'Could not check existing OVERDRIVE volumes.' }

if ($volumes -contains $databaseVolume) {
    foreach ($path in $secretPaths) {
        if (!(Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -eq 0) {
            throw "Restore the original database credential file before starting: $path"
        }
    }
}

New-Item -ItemType Directory -Force -Path $secretsDir, (Join-Path $PSScriptRoot 'backups') | Out-Null
foreach ($path in $secretPaths) {
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        if ((Get-Item -LiteralPath $path).Length -eq 0) { throw "Empty credential file: $path" }
        continue
    }

    $credential = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
    $bytes = [Text.Encoding]::ASCII.GetBytes($credential)
    $file = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try {
        $file.Write($bytes, 0, $bytes.Length)
    } finally {
        $file.Dispose()
    }
}

docker compose @composeArgs up --build --wait --wait-timeout 180
if ($LASTEXITCODE -ne 0) { throw 'OVERDRIVE startup failed. Inspect the Docker Compose logs.' }

docker compose @composeArgs ps
if ($LASTEXITCODE -ne 0) { throw 'Could not check the OVERDRIVE services.' }
