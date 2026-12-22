[CmdletBinding()]
param(
    [ValidateSet('Setup', 'Check', 'StartLocal', 'Connect', 'Status', 'Logs', 'StopTunnel', 'Stop')]
    [string]$Action = 'StartLocal'
)

$ErrorActionPreference = 'Stop'
$projectName = 'overdrive-v2-named'
$composeFile = Join-Path $PSScriptRoot 'compose.named-tunnel.yaml'
$secretDir = Join-Path $PSScriptRoot 'secrets\named-tunnel'
$settingsFile = Join-Path $secretDir 'settings.env'
$passwordFile = Join-Path $secretDir 'mysql-app.txt'
$tokenFile = Join-Path $secretDir 'tunnel-token.txt'

function Assert-File([string]$Path) {
    if (!(Test-Path -LiteralPath $Path -PathType Leaf) -or (Get-Item -LiteralPath $Path).Length -eq 0) {
        throw "Missing or empty local file: $Path. Run -Action Setup first."
    }
}

function Save-Secret([string]$Path, [string]$Prompt, [switch]$Token) {
    # Existing credentials are never regenerated or printed.
    if (Test-Path -LiteralPath $Path) { Assert-File $Path; return }
    $secureValue = Read-Host $Prompt -AsSecureString
    try {
        $value = [Net.NetworkCredential]::new('', $secureValue).Password
        if ([string]::IsNullOrEmpty($value) -or $value.Contains("`r") -or $value.Contains("`n")) {
            throw 'Enter a nonempty value on a single line.'
        }
        if ($Token -and $value -notmatch '^[A-Za-z0-9_+/=-]{40,}$') {
            throw 'Paste only the token value, not the Docker command.'
        }
        [IO.File]::WriteAllText($Path, $value, [Text.UTF8Encoding]::new($false))
    } finally {
        $value = $null
        if ($secureValue) { $secureValue.Dispose() }
    }
}

if ($Action -eq 'Setup') {
    [IO.Directory]::CreateDirectory($secretDir) | Out-Null
    if (!(Test-Path -LiteralPath $settingsFile)) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'named-tunnel.env.example') -Destination $settingsFile
    }
    Save-Secret $passwordFile 'Existing MySQL application account password (not root)'
    Save-Secret $tokenFile 'Cloudflare overdrive Tunnel token (value only)' -Token
    Write-Output "Local files prepared. Edit $settingsFile with the actual database, application user, OAuth and SMTP settings."
    return
}

if (!(Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI not found. Start Docker Desktop and reopen PowerShell.' }
Assert-File $settingsFile
$composeArgs = @('--project-name', $projectName, '--env-file', $settingsFile, '-f', $composeFile)

function Invoke-Compose([string[]]$CommandArgs) {
    & docker compose @composeArgs @CommandArgs
    if ($LASTEXITCODE -ne 0) { throw "Named Tunnel command failed: $($CommandArgs[0]). Existing data was not initialized or migrated." }
}

$engineType = & docker info --format '{{.OSType}}'
if ($LASTEXITCODE -ne 0 -or $engineType -ne 'linux') { throw 'Start Docker Desktop using Linux containers.' }

# Refuse to manage a project created from a different checkout.
$containerIds = @(& docker ps -a --filter "label=com.docker.compose.project=$projectName" --format '{{.ID}}')
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect project ownership.' }
foreach ($containerId in $containerIds) {
    if (!$containerId) { continue }
    $labelsJson = & docker inspect $containerId --format '{{json .Config.Labels}}'
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect project labels.' }
    $labels = ($labelsJson -join "`n") | ConvertFrom-Json
    if ($labels.'com.docker.compose.project.config_files' -ne $composeFile) {
        throw 'The named Docker project belongs to another configuration. No containers were changed.'
    }
}

switch ($Action) {
    'Status' { Invoke-Compose @('--profile', 'named-tunnel', 'ps', '-a') }
    'Logs' { Invoke-Compose @('--profile', 'named-tunnel', 'logs', '--tail', '80', 'gateway', 'api', 'execution', 'cloudflared') }
    'StopTunnel' { Invoke-Compose @('--profile', 'named-tunnel', 'stop', 'cloudflared') }
    'Stop' { Invoke-Compose @('--profile', 'named-tunnel', 'stop') }
    { $_ -in @('Check', 'StartLocal', 'Connect') } {
        Assert-File $passwordFile
        # config --quiet validates without printing OAuth/SMTP secrets.
        Invoke-Compose @('config', '--quiet')
        if ($Action -ne 'Connect') { Invoke-Compose @('build', 'api', 'execution', 'gateway') }
        Invoke-Compose @('run', '--rm', '--no-deps', 'api', 'node', 'apps/api/scripts/check-named-tunnel-db.mjs')
        if ($Action -eq 'Check') { return }
        if ($Action -eq 'Connect') {
            Assert-File $tokenFile
            # Prevent unrelated/old connectors serving this tunnel simultaneously.
            $runningImages = @(& docker ps --format '{{.ID}} {{.Image}}')
            if ($LASTEXITCODE -ne 0) { throw 'Could not check existing cloudflared connectors.' }
            foreach ($runningImage in $runningImages) {
                if ($runningImage -notmatch '^(\S+)\s+cloudflare/cloudflared(?::|@|$)') { continue }
                $connector = $Matches[1]
                $connectorLabels = & docker inspect $connector --format '{{json .Config.Labels}}'
                if ($LASTEXITCODE -ne 0) { throw 'Could not inspect connector ownership.' }
                $owner = (($connectorLabels -join "`n") | ConvertFrom-Json).'com.docker.compose.project'
                if ($owner -ne $projectName) { throw 'Another cloudflared connector is running. Stop the temporary connector after confirming its identity; then retry Connect.' }
            }
            Invoke-Compose @('--profile', 'named-tunnel', 'up', '-d', '--wait', '--wait-timeout', '180')
            Write-Output 'Connector started. Verify Healthy in Cloudflare and publish overdrive.dpdns.org -> http://gateway:8081.'
        } else {
            # Ensure a previous connector cannot publish the site during local verification.
            Invoke-Compose @('--profile', 'named-tunnel', 'stop', 'cloudflared')
            Invoke-Compose @('up', '-d', '--wait', '--wait-timeout', '180', 'api', 'execution', 'gateway')
            Write-Output 'Website started at http://127.0.0.1:8089. Tunnel remains stopped. Run -Action Connect after verification.'
        }
    }
}
