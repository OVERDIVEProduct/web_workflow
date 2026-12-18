[CmdletBinding()]
param(
  [ValidateSet('Both', 'Fresh', 'Upgrade')]
  [string]$Mode = 'Both',
  [string]$WorkbenchPath,
  [string]$ConnectionName
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$mysqlRoot = Join-Path $repoRoot 'mysql'

function Resolve-SqlFiles {
  $candidates = @(Get-ChildItem -LiteralPath $mysqlRoot -Filter 'OVERDRIVE_V4.2_S13_*.sql' -File)
  $fresh = $candidates | Where-Object {
    (Select-String -LiteralPath $_.FullName -Pattern 'Fresh/empty schema' -SimpleMatch -Quiet)
  }
  $upgrade = $candidates | Where-Object {
    (Select-String -LiteralPath $_.FullName -Pattern 'overdrive_s13_upgrade_schema_v1' -SimpleMatch -Quiet)
  }
  if (-not $fresh -or -not $upgrade) {
    throw "Could not identify both V4.2-S13 SQL entry points in $mysqlRoot"
  }
  return @{ Fresh = $fresh.FullName; Upgrade = $upgrade.FullName }
}

function Resolve-Workbench {
  param([string]$RequestedPath)

  if ($RequestedPath) {
    if (-not (Test-Path -LiteralPath $RequestedPath -PathType Leaf)) {
      throw "MySQL Workbench executable was not found: $RequestedPath"
    }
    return (Resolve-Path -LiteralPath $RequestedPath).Path
  }

  if ($env:MYSQL_WORKBENCH_EXE -and (Test-Path -LiteralPath $env:MYSQL_WORKBENCH_EXE -PathType Leaf)) {
    return (Resolve-Path -LiteralPath $env:MYSQL_WORKBENCH_EXE).Path
  }

  $command = Get-Command mysql-workbench.exe -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }

  $candidates = @()
  foreach ($programRoot in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    $mysqlRoot = Join-Path $programRoot 'MySQL'
    if (Test-Path -LiteralPath $mysqlRoot -PathType Container) {
      $candidates += Get-ChildItem -LiteralPath $mysqlRoot -Filter 'mysql-workbench.exe' -File -Recurse -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty FullName
    }
  }
  $localProgramsRoot = Join-Path $env:LOCALAPPDATA 'Programs\MySQL'
  if (Test-Path -LiteralPath $localProgramsRoot -PathType Container) {
    $candidates += Get-ChildItem -LiteralPath $localProgramsRoot -Filter '*.exe' -File -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -in @('mysql-workbench.exe', 'MySQL Workbench.exe') } |
      Select-Object -ExpandProperty FullName
  }
  $candidates = @($candidates | Select-Object -Unique)

  if ($candidates.Count -eq 1) { return $candidates[0] }
  throw 'MySQL Workbench was not found. Install it, add mysql-workbench.exe to PATH, or set MYSQL_WORKBENCH_EXE / -WorkbenchPath.'
}

$sqlByMode = Resolve-SqlFiles
$selectedModes = if ($Mode -eq 'Both') { @('Fresh', 'Upgrade') } else { @($Mode) }
$sqlFiles = foreach ($selectedMode in $selectedModes) {
  $path = $sqlByMode[$selectedMode]
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Required SQL file was not found: $path"
  }
  $path
}

$workbench = Resolve-Workbench $WorkbenchPath
Write-Host 'Opening SQL files in MySQL Workbench (read-only opening; nothing will be executed).' -ForegroundColor Cyan

foreach ($sqlFile in $sqlFiles) {
  # On Windows, Workbench's legacy single-dash -script opens the file.
  # Combining --query and --script is known to create a blank editor.
  Start-Process -FilePath $workbench -ArgumentList @('-script', $sqlFile) | Out-Null
  Write-Host "Opened: $sqlFile"
}

if ($Mode -eq 'Both') {
  Write-Host ''
  Write-Host 'Choose only one entry point to execute after checking the database state:' -ForegroundColor Yellow
  Write-Host '  Fresh   = empty/new database only'
  Write-Host '  Upgrade = an existing compatible S09 Ledger database only'
  Write-Host 'Do not execute both. This helper never executes SQL automatically.' -ForegroundColor Yellow
}
