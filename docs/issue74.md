# Issue #74 白板留言持久化

> 歷史設計紀錄：以下 S04～S13 升級步驟不適用於現行 S14 全新資料庫。舊版安裝器與產生器已從現行專案退場；原檔可從 Git 歷史查閱。現行操作以 [資料庫架構與操作](DATABASE_ARCHITECTURE.md) 為準。

本版沿用 MySQL 8.4 的 overdrive、API 的 mysql2 連線池及既有 Yjs 房間。正式白板支援新留言、回覆、編輯、邏輯刪除、解決及重開。本機草稿與未送出內容不在伺服器持久化範圍。既有組員不必安裝額外驗收工具或 Docker。實體遷移、權限與復原結果仍待驗收。

## 關聯圖及規格

```mermaid
erDiagram
    boards ||--o{ comments : contains
    user_accounts o|--o{ comments : verified_author
    comments o|--o{ comments : root_of_replies
    boards ||--o| board_comment_projection_state : activation
    boards ||--o| board_yjs_snapshots : snapshot
    boards ||--o{ board_yjs_updates : journal
    boards ||--o{ board_modules : modules
    boards { varchar id PK }
    user_accounts { char id PK }
    comments {
        varchar board_id PK,FK
        varchar comment_id PK
        varchar thread_id
        char user_account_id FK
        varchar root_comment_id UK
        varchar reply_root_id FK
    }
    board_comment_projection_state { varchar board_id PK,FK }
    board_yjs_snapshots { varchar board_id PK,FK }
    board_yjs_updates {
        bigint update_seq PK
        varchar board_id FK
    }
    board_modules {
        varchar board_id PK,FK
        varchar module_type PK
    }
```

完整 DDL 見 [007](../mysql/migrations/007_comments.sql) 與 [008](../mysql/migrations/008_board_comment_projection_state.sql)。comments 採 InnoDB、utf8mb4_0900_bin。下表除標記可空者外皆必填。

|欄位|型別|約束與用途|
|---|---|---|
|board_id|VARCHAR(128)|ascii_bin，外鍵 boards.id，更新與刪除 RESTRICT|
|comment_id|VARCHAR(128)|ascii_bin，與 board_id 組成主鍵|
|thread_id|VARCHAR(128)|ascii_bin，首則等於自身 ID，回覆指向首則|
|user_account_id|CHAR(36) 可空|utf8mb4_bin，外鍵 user_accounts.id，刪除會員 SET NULL，更新 RESTRICT|
|author_id|VARCHAR(128)|作者識別，不據此推算會員外鍵|
|author_name|TEXT|作者顯示名稱|
|author_avatar|MEDIUMTEXT 可空|作者頭像快照|
|body|MEDIUMTEXT|留言原文，刪除後長度為零|
|point_x、point_y|各 DOUBLE 可空|僅首則有座標|
|resolved|TINYINT UNSIGNED 可空|首則 0 或 1，回覆 NULL|
|is_deleted|TINYINT UNSIGNED|0 或 1，預設 0|
|created_at_ms|BIGINT UNSIGNED|建立時間，Unix 毫秒|
|edited_at_ms|BIGINT UNSIGNED 可空|編輯時間，Unix 毫秒|
|root_comment_id|VARCHAR(128) 可空|ascii_bin，STORED，僅首則取自身 ID|
|reply_root_id|VARCHAR(128) 可空|ascii_bin，STORED，僅回覆取 thread_id|

三個輸入 ID 限 1–128 位 ASCII 英數與連字號。對照原議題草案，實作容納非 UUID 的既有 Yjs ID，合併前請確認此差異。四組 CHECK 管理 ID、刪除旗標、刪除正文、首則和回覆欄位。唯一索引 (board_id, root_comment_id) 提供第三組外鍵 (board_id, reply_root_id) 的自參照目標，禁止跨板及回覆指向回覆。一般索引涵蓋此回覆鍵、(board_id, thread_id, created_at_ms, comment_id) 和 user_account_id。

board_comment_projection_state 使用 InnoDB、utf8mb4_unicode_ci。四欄皆非空。board_id 為 VARCHAR(128) ascii_bin 主鍵，參照 boards.id，刪板 CASCADE、更新 RESTRICT。board_revision 與 through_update_seq 為 BIGINT UNSIGNED，前者至少 1。activated_at 為 TIMESTAMP(6)，預設 CURRENT_TIMESTAMP(6)。這是一次性啟用基準，不是每次更新的游標。

## 寫入、同步和復原

1. API 的 server.js 使用 createMysqlPoolOptions() 共用連線池。沿用 MYSQL_HOST、MYSQL_PORT、MYSQL_DATABASE、MYSQL_USER、MYSQL_PASSWORD 或 MYSQL_PASSWORD_FILE 以及原有 TLS 設定。不要把密碼寫入 Git 或前端環境變數。
2. CreateBoardDialog 新板與範本經 createReactFlowBoard，WorkflowEditor 正式副本及 JSON 匯入經 importBoardJson。只傳設定與圖形，重編 ID，不複製來源討論。驗證模組、初始 Snapshot、空 Journal 和空留言後同交易啟用。失敗應回滾整板。
3. 協作房間在候選 Y.Doc 驗證留言，寫入排隊。上鎖後複核會話與 board:edit。解決及重開另外使用現有擁有者／管理者能力 board:delete 作授權判斷，不刪板。作者才可編輯或刪除自己的訊息。刪除首則保留有效回覆，完全刪除後拒絕延遲回覆。
4. 已啟用板同交易核對修訂與水位、寫模組、Journal 及 comments 差異。按白板及更新摘要去重，成功提交才套用至房間並廣播。同步完成並不等於收到持久化確認。失敗時保留未確認內容，不用空白狀態覆蓋資料，從伺服器重連核對再重試。
5. 以 board_yjs_snapshots 的 state_update、state_vector 和 through_update_seq 為基準，按本板序號重播後續 board_yjs_updates。啟用板核對 SQL 留言投影，衝突時停止並保全兩端。舊板尚未啟用時沿用 Yjs，未必有 SQL 留言列。既有本機或 LevelDB 資料不會自動轉入 MySQL。

## 組員更新與安全回復

先確認團隊核准的資料庫版本與維護時間。一般成員只更新自己的授權環境，共用環境由一位維護者執行。第一次遷移、舊資料轉換及還原演練必須先在隔離副本完成。不得拿平日開發庫或正式庫做破壞性驗收。下列指令分段使用，從專案根目錄執行。請使用同一個 PowerShell 視窗。

### 1. 安裝與檢查

```powershell
npm ci
if ($LASTEXITCODE) { throw '依賴安裝失敗' }
npm run db:check
if ($LASTEXITCODE) { throw 'Installer 與 migrations 不一致' }
```

### 2. 停寫、確認目標、備份

停止所有 API、協作及其他寫入程序，保持 MySQL 運行。範例為預設本機連線。使用獲准的維護帳號，密碼只在提示時輸入。核對 UUID、位置、端口、資料庫、版本、帳號、嚴格模式及兩項檢查開關。目標不明、開關非 1、殘留暫存表、同名例程或不明備份表均停止。

```powershell
$maint = Read-Host 'MySQL 維護帳號'
$conn = @('--no-defaults','--protocol=TCP','-h','127.0.0.1','-P','3306','-u',$maint,'-p')
mysql.exe @conn overdrive -e "SELECT @@server_uuid,@@hostname,@@port,DATABASE(),VERSION(),CURRENT_USER(),@@sql_mode,@@foreign_key_checks,@@unique_checks; SHOW TABLES; SHOW PROCEDURE STATUS WHERE Db='overdrive' AND Name='migrate_comments_v004';"
if ($LASTEXITCODE) { throw '目標檢查失敗' }
```

確認後另行執行。備份存於專案外的私人目錄，請保護其存取權。雜湊只驗證檔案，不證明可還原。

```powershell
$backup = Join-Path $env:LOCALAPPDATA ('overdrive-' + [guid]::NewGuid().ToString('N') + '.sql')
if (Test-Path -LiteralPath $backup) { throw '備份名稱已存在' }
mysqldump.exe @conn --single-transaction --routines --triggers --events --hex-blob --no-tablespaces --set-gtid-purged=OFF --databases overdrive "--result-file=$backup"
if ($LASTEXITCODE -or !(Test-Path -LiteralPath $backup) -or (Get-Item $backup).Length -eq 0) { throw '備份失敗，禁止更新' }
Get-FileHash -LiteralPath $backup -Algorithm SHA256
```

備份含固定 USE overdrive，可能含重建表的語句。只交由維護者在另一個空白隔離環境演練還原，比對代表性白板、會員、留言、模組、Snapshot、Journal 及啟用狀態。未成功還原前不要繼續。

### 3. 只套用缺少的版本

基礎資料表與 001–006 已核對，且已獲准更新的環境，才可按順序逐檔執行以下 PowerShell 指令。每一段都要核對目標與結果。使用 cmd 的輸入重導向保留 SQL 原始位元組，避免 Windows PowerShell 重新編碼。預設假設兩版都缺，已完成的版本請跳過。不要使用 --force。MySQL 8.4 CLI 須支援 DELIMITER 及批次模式，輸入檔為 UTF-8。

```powershell
if ($maint -notmatch '^[A-Za-z0-9_]+$') { throw '請由維護者確認帳號格式' }
cmd.exe /d /c "mysql.exe --no-defaults --protocol=TCP -h 127.0.0.1 -P 3306 -u $maint -p --default-character-set=utf8mb4 overdrive < mysql\migrations\007_comments.sql"
if ($LASTEXITCODE) { throw '007 失敗，保持停寫' }
mysql.exe @conn overdrive -e "SHOW CREATE TABLE comments; SHOW INDEX FROM comments; SELECT COUNT(*) FROM comments;"
if ($LASTEXITCODE) { throw '007 結構驗證失敗' }
```

核對三組外鍵、四組 CHECK、生成欄、索引及新舊資料逐筆映射後才執行 008。

```powershell
if ($maint -notmatch '^[A-Za-z0-9_]+$') { throw '請由維護者確認帳號格式' }
cmd.exe /d /c "mysql.exe --no-defaults --protocol=TCP -h 127.0.0.1 -P 3306 -u $maint -p --default-character-set=utf8mb4 overdrive < mysql\migrations\008_board_comment_projection_state.sql"
if ($LASTEXITCODE) { throw '008 失敗，保持停寫' }
mysql.exe @conn overdrive -e "SHOW CREATE TABLE board_comment_projection_state; SELECT COUNT(*) FROM board_comment_projection_state;"
if ($LASTEXITCODE) { throw '008 結構驗證失敗' }
```

本段原先描述的舊版 `board_schema_install.sql` 已退場，不能在 S14 環境執行；需追查舊版安裝方式時，請從 Git 歷史查閱。S14 全新環境只使用現行初始化 SQL。舊版 SQL 物件名 v004 及輸出 005 projection state verified 是歷史命名。

### 4. 歷史補建及故障處置

- 既有 comments 表轉換與從 Yjs 補建是兩件事。007 先核對舊 workflows 到 boards 的映射，在暫存表先建首則再建回覆，驗證後原子改名，保留 comments_v003_backup。008 不會替既有板自動啟用。
- 無舊板需要轉換就跳過補建。舊板按[補建指引](../mysql/migrations/comments-backfill.md)先唯讀預檢，可信來源須是同一修訂、事故前獨立保存且驗證完整的歷史。核對板 ID、修訂、水位、快照與每筆更新摘要。缺證據、衝突或超限就停止，不以現況生成自證。停寫後先做一板，逐板確認，不先跑全庫。提交未知時保持停寫，另外查核啟用基準與投影，不盲目重送。
- DDL 不受一般交易回滾保護。失敗先保存錯誤、表定義、備份與新增量，停止所有寫入。禁止刪表、清空、刪啟用紀錄或只退 API。依 [007 回切](../mysql/migrations/007_comments.md) 和 [008 回復](../mysql/migrations/008_board_comment_projection_state.md) 在隔離副本演練完整回復，確認增量已保全及一致後由維護者核准切換。保留舊庫供核對。

### 5. 啟動及人工驗收

所有寫入服務更新至相同版本。預設 5173、8787、3001 若有其他專案程序佔用，先停止驗收，避免誤用舊服務。確認本機設定指向已核准環境，再執行：

```powershell
npm run dev:local
```

沿用 scripts/start-local.ps1，預設 127.0.0.1、3306、overdrive、overdrive_app。依提示輸入密碼，勿把密碼放進參數。開啟 http://127.0.0.1:5173/workflows 。用兩個獨立瀏覽器設定檔及兩個測試會員，不使用匿名開發模式驗證擁有者。

|時間|操作|預期|
|---|---|---|
|0–5 分|A 建立伺服器測試白板，邀請 B 為編輯者。取消草稿後新增中文、Markdown 留言並編輯|草稿不留存，B 即時看見正文和作者|
|5–10 分|B 回覆，嘗試修改 A 的留言。A 解決再重開|B 只能操作自己的訊息，不能解決。狀態同步，解決時保留歷史|
|10–15 分|A 刪除根留言，再刪完各自的回覆。刷新、重登並由另一瀏覽器或裝置重進|有回覆時保留討論，全刪後不復活。另留一串驗證仍可恢復|
|15–25 分|建立非空範本、JSON 匯入，從本機草稿建立正式副本。切換另一板並撤銷 B 權限|圖形、群組保留，副本不含來源討論。不同板不串資料，撤權後不得再寫入|

若只看見本機模式、未確認保存或連線異常，停止判定，記下步驟、角色、時間、預期與實際、去識別畫面及錯誤代碼。不要上傳 .env、Cookie、SQL 備份、私人留言或原始日誌。
