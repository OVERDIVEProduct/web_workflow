# Issue #69 留言通知與 Windows 驗收

## 本機更新

只對自己的 MySQL 8.4 測試庫操作。先停下本機 API、背景寫入及協作服務，確認主機、埠、資料庫和帳號。以下採用 dev:local 預設的 127.0.0.1、3306 和 overdrive。請依本機設定調整，使用具備備份、建立資料表與預存程序、更新 schema_migrations 權限的本機帳號。密碼由 mysql 提示輸入。

從專案根目錄開啟 PowerShell。使用 Git Bundle 時先確認目前工作區乾淨，且本機沒有同名分支。若有未提交內容或同名分支，請先停下，另用乾淨的 checkout。

```powershell
git status --short
git branch --list feature/69-comment-notifications
git fetch origin main
git bundle verify "$HOME\Downloads\issue69.bundle"
git fetch "$HOME\Downloads\issue69.bundle" refs/heads/feature/69-comment-notifications
git switch -c feature/69-comment-notifications FETCH_HEAD
npm ci
npm run db:check
$local = @('--protocol=TCP','-h','127.0.0.1','-P','3306','-u','root','-p')
mysql @local overdrive -e "SELECT @@hostname,@@port,DATABASE(),VERSION(); SELECT version,HEX(checksum) FROM schema_migrations; SHOW TABLES LIKE 'comment_notifications';"
```

只接受版本 V4.2-S14，原版 29 表校驗碼為
`0b958493fcd705a98380ffab9d56f102787b37d0636d34ce81a207f3f5336b37`。
若校驗碼不同、資料表不符或存在不明程序，請停下核對。新版 30 表校驗碼為
`688fdc7525b386b6b77694c560288f4287c37aaf91594b172882fc0ab0387965`。
新版直接驗證即可。

備份至專案外，確認備份成功並在另一個隔離實例驗證可還原。每一步發生錯誤都應停止。不要用全新初始化 SQL 處理既有資料。

```powershell
$backup = Join-Path $HOME ("overdrive-before-69-" + (Get-Date -Format yyyyMMddHHmmss) + ".sql")
mysqldump @local --single-transaction --hex-blob --routines --triggers --no-tablespaces "--result-file=$backup" overdrive
if ($LASTEXITCODE -ne 0) { throw '備份失敗' }
```

確認還原測試通過後再執行。使用 MySQL 用戶端讀檔可避免 PowerShell 重編碼。

```powershell
mysql @local --default-character-set=utf8mb4 overdrive -e "source mysql/migrations/013_comment_notifications.sql"
if ($LASTEXITCODE -ne 0) { throw '遷移失敗，請停止' }
mysql @local overdrive -e "SELECT version,HEX(checksum) FROM schema_migrations; SHOW CREATE TABLE comment_notifications; SHOW INDEX FROM comment_notifications;"
```

確認校驗碼為上列新版值，並有 PRIMARY、uq_comment_event、ix_inbox、ix_unread。SQL 新增 comment_notifications 的 id、board_id、comment_id、update_seq、event_kind、actor_id、recipient_id、created_at、read_at，更新單筆契約校驗碼與時間。舊留言和 Yjs 歷史保持不變，不補發舊事件。正常完成後可重跑。

MySQL DDL 會自動提交。若中斷，維持停寫並檢查錯誤、表結構、校驗碼和 overdrive_s14_notifications_013 程序。若僅剩本次建立的程序，先由管理員核對定義及執行狀態再處理。不要刪表或手動偽造校驗碼。未知狀態應將備份還原至獨立資料庫驗證，搭配原版程式復原。

## 人工驗收

1. 執行 `npm run dev:local`，使用不同瀏覽器設定檔登入 Owner、Editor、Viewer。準備兩張已啟用留言投影的共用白板。
2. Editor 停留在白板列表。Owner 到第一張白板留言，再到第二張留言。Editor 開啟小鈴鐺，應看到兩張白板，最新在前，Owner 不收到自己的通知。可按「只看此白板」。
3. Editor 點通知，應開啟對應白板、置中討論串並標為已讀。Editor 回覆後，Owner 應收到回覆。另開不參與討論的 Editor 應只收到新增留言。
4. Owner 標為已解決，再重新開啟。Editor 收到兩筆狀態事件，舊通知跟著顯示最新解決狀態，原已讀狀態不變。只有 Owner 能改解決狀態，訊息只能由原作者編輯、刪除。
5. 逐筆或全部已讀後重新整理、重新登入、切換分頁檢查。全部已讀跨白板生效。操作回應立即更新，其他分頁聚焦或前景每 15 秒重新查詢。
6. Viewer 不應看到通知、留言或回覆入口。撤銷 Editor 權限後重新開啟通知，白板名稱與摘要應消失。刪除留言或白板後應無法再透過舊通知開啟。登出後請求應回應 401。

## 整合方式

GET /api/comment-notifications 驗證 Session 與 account，支援 before、board、count。POST 同一路徑使用 read 指定通知 ID 或 all，另驗證 Origin。讀取與標記皆限定本人及目前具備 board:edit 的白板。每頁 20 筆。

Yjs 寫入在白板鎖與既有留言投影交易內依實際異動建立通知，使用白板、訊息、journal 序號、事件類型和收件者去重。回覆和狀態事件依可驗證的 user_account_id 找參與者。歷史匿名或缺少帳號對應的留言不靠暱稱猜測身分。沒有啟用投影的舊白板不產生通知。沒有使用金流通知或更動 metadata outbox。
