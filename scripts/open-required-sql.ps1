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

if ($Mode -ne 'Fresh') {
  Write-Host '已有資料請先執行 npm.cmd run db:status:local。確認本人個人開發庫及停寫後，再執行 npm.cmd run db:update。' -ForegroundColor Yellow
  if ($Mode -eq 'Upgrade') { return }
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

$sqlFile = Join-Path $mysqlRoot 'S14_全新資料庫初始化.sql'
if (-not (Test-Path -LiteralPath $sqlFile -PathType Leaf)) { throw "Required SQL file was not found: $sqlFile" }
$workbench = Resolve-Workbench $WorkbenchPath
Write-Host '初始化檔僅適用於全新空庫。此指令只開啟檔案，不執行 SQL。' -ForegroundColor Cyan
Start-Process -FilePath $workbench -ArgumentList @('-script', ('"' + $sqlFile + '"')) | Out-Null
