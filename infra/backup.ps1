$ErrorActionPreference = 'Stop'
$composeFile = Join-Path $PSScriptRoot 'compose.yaml'
$backupName = [DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss-fff'Z'")
$backupRoot = Join-Path $PSScriptRoot 'backups'
$stagingName = "$backupName.partial"
$stagingPath = Join-Path $backupRoot $stagingName
$dockerPath = "/backups/$stagingName"

$running = docker compose -f $composeFile ps --status running --services
if ($LASTEXITCODE -ne 0) { throw 'Could not check the OVERDRIVE services.' }
foreach ($service in @('gateway', 'collaboration', 'mysql')) {
    if ($running -notcontains $service) { throw "Start OVERDRIVE before taking a backup. Missing: $service." }
}

New-Item -ItemType Directory -Path $stagingPath | Out-Null
try {
    docker compose -f $composeFile stop gateway collaboration
    if ($LASTEXITCODE -ne 0) { throw 'Could not pause the gateway and collaboration service.' }

    docker compose -f $composeFile exec -T mysql sh -c 'MYSQL_PWD=$(cat /run/secrets/mysql_root_password) exec mysqldump --user=root --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF --default-character-set=utf8mb4 --result-file=$1 overdrive' sh "$dockerPath/overdrive.sql"
    if ($LASTEXITCODE -ne 0) { throw 'MySQL backup failed.' }

    docker compose -f $composeFile run --rm --no-deps --entrypoint tar collaboration -czf "$dockerPath/collaboration.tar.gz" -C /data/collaboration .
    if ($LASTEXITCODE -ne 0) { throw 'Collaboration backup failed.' }

    Rename-Item -LiteralPath $stagingPath -NewName $backupName
    Write-Output (Join-Path $backupRoot $backupName)
} finally {
    docker compose -f $composeFile start --wait --wait-timeout 90 collaboration gateway
    if ($LASTEXITCODE -ne 0) { throw 'Could not resume OVERDRIVE. Inspect the Docker Compose logs.' }
}
