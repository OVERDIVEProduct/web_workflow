# Issue #105 新手導覽與 Windows 驗收

## 本機資料庫

先停止 API、協作服務與其他寫入。確認 MySQL 8.4 是自己的本機測試實例。全新空庫可直接用本分支的 S14 初始化 SQL。已有資料時，**先備份並確認可還原**。只支援已完成 013 的 S14 或已套用本版的資料庫。若仍在 29 表版，請先查閱 [013 說明](comment-notifications.md)。其他版本或未知校驗碼請停止，不要重建資料庫。

以下 PowerShell 在專案根目錄執行。依本機環境更改連接埠、帳號及資料庫名稱。需有讀取結構、ALTER 及更新 schema_migrations 權限。備份存放在專案外。

```powershell
npm ci
npm run db:check
$db = 'overdrive'
$env:MYSQL_TCP_PORT = '3306'
$env:MYSQL_USER = 'root'
$conn = @('--protocol=TCP','-h','127.0.0.1','-P',$env:MYSQL_TCP_PORT,'-u',$env:MYSQL_USER,'-p')
mysql @conn $db -e "SELECT @@hostname,@@port,DATABASE(),VERSION(); SELECT version,HEX(checksum) FROM schema_migrations;"
if ($LASTEXITCODE) { throw '無法確認目標' }
$backup = Join-Path $HOME ("overdrive-105-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".sql")
mysqldump @conn --single-transaction --routines --triggers --no-tablespaces --result-file=$backup $db
if ($LASTEXITCODE -or !(Get-Item $backup).Length) { throw '備份失敗' }
```

確認備份可用後，於同一視窗執行。plan 僅檢查，apply 會新增可空欄位、驗證結構並更新 S14 單筆校驗碼。若在 ALTER 後中斷，可重新執行。MySQL DDL 會隱含提交。舊版 API 會拒絕新校驗碼，若需回舊分支，請使用另一個隔離庫還原備份。

```powershell
try {
  $env:MYSQL_PASSWORD = [Net.NetworkCredential]::new('',(Read-Host 'MySQL 密碼' -AsSecureString)).Password
  node scripts/database/onboarding.mjs $db plan
  if ($LASTEXITCODE) { throw '計畫不符合，停止' }
  node scripts/database/onboarding.mjs $db apply
  if ($LASTEXITCODE) { throw '更新未完成，停止' }
} finally {
  Remove-Item Env:MYSQL_PASSWORD -ErrorAction SilentlyContinue
}
mysql @conn $db -e "SHOW COLUMNS FROM user_accounts LIKE 'onboarding_stage'; SELECT version,HEX(checksum) FROM schema_migrations;"
```

預期校驗碼為 `decb5f0f0ea5d993f2e0b4c7678015295a10316cff207e5020055013c5a6d9c5`。完成後依 README 啟動服務。

## 狀態與驗收

GET / PUT `/api/account/onboarding?account=<登入帳號 ID>` 依 Cookie 驗證帳號。PUT 只接受當前階段名稱或 skip，不能任意指定進度。建立白板成功的交易負責從 waiting 進入 editor。舊帳號維持 NULL。新建白板使用現有 metadata_json.creationMode 區分 n8n 和範本來源，缺少來源的白板只介紹實際可用的一般工具。

1. 舊帳號進總覽應無導覽。用新 Email 註冊，進入總覽看 7 步。中途重整應從該階段第一步開始。完成後留在總覽，狀態從 home 變成 create。
2. 自行開啟建立白板。按 Esc 暫停，再關閉並重開視窗。走完 5 步，確認名稱、模式不變且未自動建立，狀態為 waiting。選「範本選擇」後須輸入名稱、按下一步才進入範本清單。
3. 建立 n8n 白板後等同步完成，查看編輯器與節點、執行按鈕。完成後狀態為 done。重新登入、跨瀏覽器確認不重播。用另一帳號驗收心智圖或流程圖，不應介紹 Execute Workflow。
4. 首頁或建立白板導覽按 Skip 後，建立白板時不再顯示該組導覽，成功建立後仍會出現編輯器導覽。編輯器按 Skip 後不再顯示編輯器導覽，並保留首頁組完成或略過的紀錄。既有 skipped 維持全部略過，done 維持完成。狀態跨瀏覽器保存。中途離開不會自動 Skip。用邀請連結進入時不應跳轉。
5. 調整視窗大小及工具列方向，確認高亮跟隨，結束後可正常編輯、留言、分享及預覽。只讀者不可編輯。

瀏覽器自動測試使用專案現有 Playwright。於 apps/web 執行 `npm run dev -- --port 5195`，另一視窗在根目錄設定 CHROMIUM_PATH 指向本機 Chromium 或 Chrome，再執行 `node apps/web/test/browser/onboarding.browser.mjs`。測試使用模擬帳號 API 與協作傳輸。資料庫測試沿用 s14Database.mysql.test.js 隔離環境變數，執行 `node --test apps/api/test/onboarding.mysql.test.js`。
