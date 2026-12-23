# Only return fixed command names that a fresh PowerShell child can resolve.
foreach ($name in 'npm.cmd', 'npm') {
    if (!(Get-Command $name -CommandType Application,ExternalScript -ErrorAction SilentlyContinue)) { continue }
    try {
        $version = & $name --version 2>$null
        if ($? -and $version -match '^\d+\.\d+\.\d+') { return $name }
    } catch {
        continue
    }
}
throw '[npm] 無法執行 npm.cmd 或 npm。請確認已安裝 Node.js，檢查 PATH，重新開啟終端機後執行 npm --version。'
