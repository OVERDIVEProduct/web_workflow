$ErrorActionPreference = 'Stop'
$token = Read-Host 'Paste the ngrok Authtoken' -AsSecureString
$value = [Net.NetworkCredential]::new('', $token).Password.Trim()
if ($value -notmatch '^[A-Za-z0-9_-]{20,}$') {
    throw 'Paste the Authtoken value only.'
}

$secretDirectory = Join-Path $PSScriptRoot 'secrets'
[IO.Directory]::CreateDirectory($secretDirectory) | Out-Null
[IO.File]::WriteAllText((Join-Path $secretDirectory 'ngrok-authtoken.txt'), $value)
Remove-Variable token, value
Write-Output 'ngrok Authtoken saved locally.'
