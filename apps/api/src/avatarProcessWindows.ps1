param(
  [Parameter(Mandatory=$true)][string]$NodeExecutable,
  [Parameter(Mandatory=$true)][string]$WorkerPath,
  [Parameter(Mandatory=$true)][ValidateRange(1048576,2147483648)][UInt64]$MemoryBytes,
  [Parameter(Mandatory=$true)][ValidateRange(1,30)][int]$CpuSeconds
)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -Path (Join-Path $PSScriptRoot 'avatarProcessWindows.cs')
  exit ([AvatarProcessWindows]::Run($NodeExecutable, $WorkerPath, $MemoryBytes, $CpuSeconds))
} catch { exit 74 }
