# Run with powershell -ExecutionPolicy Bypass -File infra/test/named-tunnel.test.ps1
# Isolated command simulation: no Docker daemon, real secrets or database access.
$ErrorActionPreference = 'Stop'
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('overdrive-named-test-' + [Guid]::NewGuid().ToString('N'))
$secretDir = Join-Path $fixture 'secrets\named-tunnel'
[IO.Directory]::CreateDirectory($secretDir) | Out-Null
$source = Join-Path (Split-Path $PSScriptRoot -Parent) 'named-tunnel.ps1'
$scriptPath = Join-Path $fixture 'named-tunnel.ps1'
Copy-Item -LiteralPath $source -Destination $scriptPath
foreach ($file in @('settings.env', 'mysql-app.txt', 'tunnel-token.txt')) {
    [IO.File]::WriteAllText((Join-Path $secretDir $file), 'test-fixture-only')
}
$global:namedTestCalls = @()
$global:namedTestScenario = ''

function global:docker {
    $command = $args -join ' '
    $global:namedTestCalls += $command
    $global:LASTEXITCODE = 0
    if ($args[0] -eq 'info') { return 'linux' }
    if ($args[0] -eq 'ps') {
        if ($global:namedTestScenario -eq 'wrong-checkout' -and $command.Contains('-a')) { return 'old-project' }
        if ($global:namedTestScenario -eq 'foreign-connector' -and !$command.Contains('-a')) { return 'temporary cloudflare/cloudflared:2026.12.2' }
        return
    }
    if ($args[0] -eq 'inspect') {
        if ($global:namedTestScenario -eq 'wrong-checkout') {
            return '{"com.docker.compose.project.config_files":"C:\\other\\compose.yaml"}'
        }
        return '{}'
    }
    if ($global:namedTestScenario -eq 'bad-schema' -and $command.Contains('check-named-tunnel-db.mjs')) {
        $global:LASTEXITCODE = 1
    }
}

function Assert([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}
function Run-Scenario([string]$Scenario, [string]$Action, [bool]$Fails) {
    $global:namedTestCalls = @()
    $global:namedTestScenario = $Scenario
    $didFail = $false
    try { & $scriptPath -Action $Action | Out-Null } catch { $didFail = $true }
    Assert ($didFail -eq $Fails) "Unexpected result: $Scenario / $Action"
    foreach ($command in $global:namedTestCalls) {
        if ($command.StartsWith('compose ')) {
            Assert ($command.Contains('--project-name overdrive-v2-named')) 'Missing isolated project name.'
            Assert ($command.Contains('compose.named-tunnel.yaml')) 'Wrong Compose configuration.'
            Assert (!$command.Contains('--token ')) 'Token must not appear in Docker arguments.'
        }
    }
}

try {
    Run-Scenario 'normal' 'Setup' $false
    Assert ([IO.File]::ReadAllText((Join-Path $secretDir 'mysql-app.txt')) -eq 'test-fixture-only') 'Setup must preserve existing DB credentials.'
    Assert ([IO.File]::ReadAllText((Join-Path $secretDir 'tunnel-token.txt')) -eq 'test-fixture-only') 'Setup must preserve an existing token.'
    Assert ($global:namedTestCalls.Count -eq 0) 'Setup must not start Docker services.'

    Run-Scenario 'normal' 'StartLocal' $false
    $commands = $global:namedTestCalls -join "`n"
    Assert ($commands.IndexOf('check-named-tunnel-db.mjs') -lt $commands.IndexOf('up -d')) 'DB preflight must precede service startup.'
    Assert ($commands.Contains('--profile named-tunnel stop cloudflared')) 'Local preparation must stop its connector.'
    Assert (!$commands.Contains('--profile named-tunnel up')) 'Local preparation must not connect a tunnel.'

    Run-Scenario 'bad-schema' 'StartLocal' $true
    Assert (!(($global:namedTestCalls -join "`n").Contains('up -d'))) 'Failed schema check must block startup.'

    Run-Scenario 'foreign-connector' 'Connect' $true
    Assert (!(($global:namedTestCalls -join "`n").Contains('up -d'))) 'Foreign connector must block publication.'

    Run-Scenario 'wrong-checkout' 'Stop' $true
    Assert (!(($global:namedTestCalls -join "`n").Contains('compose '))) 'Wrong checkout must not be managed.'

    Run-Scenario 'normal' 'Connect' $false
    Assert (($global:namedTestCalls -join "`n").Contains('--profile named-tunnel up -d --wait')) 'Connect must start its profiled connector.'

    Run-Scenario 'normal' 'StopTunnel' $false
    Assert (($global:namedTestCalls -join "`n").Contains('stop cloudflared')) 'StopTunnel must target only cloudflared.'

    [IO.File]::Delete((Join-Path $secretDir 'tunnel-token.txt'))
    Run-Scenario 'normal' 'Connect' $true
    Assert (!(($global:namedTestCalls -join "`n").Contains('up -d'))) 'Missing token must block publication.'

    [IO.File]::Delete((Join-Path $secretDir 'mysql-app.txt'))
    Run-Scenario 'normal' 'StartLocal' $true
    Assert (!(($global:namedTestCalls -join "`n").Contains('build api'))) 'Missing DB password must block build/start.'
    Write-Output 'PASS: 9 Named Tunnel orchestration scenarios (mock Docker only).'
} finally {
    Remove-Item Function:\docker
    # Remove only the known fixture files created above; no recursive deletion.
    foreach ($file in @('settings.env', 'mysql-app.txt', 'tunnel-token.txt')) {
        $path = Join-Path $secretDir $file
        if (Test-Path -LiteralPath $path -PathType Leaf) { [IO.File]::Delete($path) }
    }
    [IO.File]::Delete($scriptPath)
    [IO.Directory]::Delete($secretDir)
    [IO.Directory]::Delete((Join-Path $fixture 'secrets'))
    [IO.Directory]::Delete($fixture)
    Remove-Variable namedTestCalls, namedTestScenario -Scope Global
}
