# Issue #74 歷史留言補建

> 歷史 Migration 說明，僅供版本追溯。現行 S14 全新庫使用 `mysql/S14_全新資料庫初始化.sql`；下列舊版補建流程不適用於 S14，舊版安裝器可從 Git 歷史查閱。

適用於 MySQL 8.4，目前版本的實體整合仍待驗收。每位組員都需要更新自己的資料庫結構。有歷史白板需要保留時，才需要逐板或批次補建。未補建的白板保持原有狀態，新建正式白板（含範本）及正式 JSON 匯入或正式副本會驗證初始資料後啟用。既有 JSON 格式只傳輸白板設定及圖形。

請先閱讀[交付與安全更新指引](../../docs/issue74.md)。下列 SOURCE 僅示意先後順序，僅執行尚未套用且已核准的檔案，逐檔確認。勿覆寫既有備份。

## Windows 本機準備

1. 停止執行 API、協作、Worker 及其他會寫入白板資料的服務。用 `Ctrl+C` 結束先前執行的開發命令。使用 Compose 時先用 `docker compose -f infra/compose.yaml ps --services` 確認服務，再停止寫入服務，保持 MySQL 運行。
2. 確認連到預期的本機資料庫。使用既有根目錄 `.env` 或 PowerShell 工作階段環境變數，例如 `$env:MYSQL_HOST = '127.0.0.1'`。工具沿用 API 的 `MYSQL_PORT`、`MYSQL_DATABASE`、`MYSQL_USER`、`MYSQL_PASSWORD`／`MYSQL_PASSWORD_FILE` 和 TLS 設定。備份及結構升級由具備相應權限的操作者執行。
3. 建立並驗證停寫期間的備份。以下命令在儲存庫根目錄的 PowerShell 執行。請替換帳號、連接埠及備份目錄。CLI 會提示輸入密碼。

   ```powershell
   mysqldump.exe -h 127.0.0.1 -P 3306 -u root -p --single-transaction --routines --triggers --events --databases overdrive --result-file=C:\backup\overdrive-before-comments.sql
   if ($LASTEXITCODE) { throw 'mysqldump failed' }
   Get-FileHash C:\backup\overdrive-before-comments.sql -Algorithm SHA256
   ```

   在另一個獨立 MySQL 8.4 實例或容器還原備份，核對代表性白板、留言、Snapshot、Journal 與啟用紀錄。備份含 `USE overdrive`，需在隔離實例驗證。保護備份的存取權限，避免將備份或本機資料加入 Git。
4. 原版流程曾在基礎資料表建立後執行 `board_schema_install.sql`；該安裝器已退場，僅能從 Git 歷史查閱。下列 SOURCE 命令是歷史紀錄，不能用於現行 S14 資料庫。若需核對舊版 007 與 008，參閱 [007 升級說明](007_comments.md) 與 [008 升級說明](008_board_comment_projection_state.md)。

   ```sql
   SELECT DATABASE(), @@hostname, @@port;
   SOURCE mysql/migrations/004_team_project_access.sql
   SOURCE mysql/migrations/005_board_team_permissions.sql
   SOURCE mysql/migrations/006_board_team_guest_invitations.sql
   SOURCE mysql/migrations/007_comments.sql
   SOURCE mysql/migrations/008_board_comment_projection_state.sql
   SHOW CREATE TABLE comments;
   SHOW CREATE TABLE board_comment_projection_state;
   ```

## 預檢、補建及驗證

```powershell
$Board = 'board-00000000-0000-4000-8000-000000000000'
$Evidence = 'C:\backup\verified-comment-history.json'
npm run --silent comments:backfill --workspace api -- --board $Board --evidence $Evidence > "$env:TEMP\comments-preflight.json"
npm run --silent comments:backfill --workspace api -- --all --evidence $Evidence > "$env:TEMP\comments-batch-preflight.json"
npm run --silent comments:backfill --workspace api -- --board $Board --evidence $Evidence --apply --writers-stopped > "$env:TEMP\comments-apply.json"
npm run --silent comments:backfill --workspace api -- --all --evidence $Evidence --apply --writers-stopped > "$env:TEMP\comments-batch-apply.json"
npm run --silent comments:backfill --workspace api -- --board $Board > "$env:TEMP\comments-reconcile.json"
$LASTEXITCODE
```

把 `$Board` 換成實際白板 ID。最後一條單板查詢可對已啟用白板執行完整唯讀對帳。工具以 stdout 輸出 JSON，stderr 顯示作業摘要。請把報告保存在 Git 工作區外。正式寫入需要同時提供 `--apply --writers-stopped`，由操作者確認停寫。**目前僅支援停機維護。** 確認旗標無法替代關閉程序，尤其無法隔離舊版服務或外部腳本。

退出碼 `0` 為正常完成，請查看個別白板狀態；`1` 表示個別白板失敗或使用者中止；`2` 表示參數或系統性失敗，包括無法確定提交結果。批次只掃描尚未啟用、未刪除的正式白板。若作業中止，報告可能只包含已取得的白板，下次重新掃描即可。提交狀態不確定時，先完成唯讀對帳再決定後續操作。

資料衝突須保全資料並人工對帳。工具不會改寫原始 Yjs、重新產生 ID 或從歷史作者字串綁定會員。補建完成後先核對 JSON 報告與已啟用白板的唯讀結果，再啟動已升級的 API、協作及其他服務。用測試白板驗證能新增留言、重開後可恢復，再恢復正常使用。不需要補建歷史資料的組員可在完成結構升級後直接啟動新版服務並建立新白板。

## PR 資料庫更新注意事項

各組員使用各自的本機 MySQL。資料庫結構升級為必要操作，歷史留言補建為選擇性操作。需要保留既有白板及留言者先停寫並驗證備份，再執行結構升級、唯讀預檢及歷史補建。無歷史資料補建需求者可完成結構升級後直接建立新白板。既有未補建白板會保留原有資料與啟用狀態。

原 #74 的 004／005 即 007／008，SQL 內容相同。既有 Volume 須人工執行尚未安裝的 migrations，以實際表結構確認結果。Migration 指定 `overdrive` schema。

## 歷史完整性證據

此工具保持停機維護模式。先停止所有 API 與其他 DB 寫入者，確認 MySQL host、port、schema 與備份屬於同一環境。CLI 會輸出私人操作日誌用的目標識別，並檢查 MySQL 8.4、`overdrive`、必要的 InnoDB 表、欄位、索引與外鍵。先備份，再依序補齊 001–006、007、008。CLI 本身不會執行 DDL，也不會因為執行 Dry Run 改變白板狀態。

尚未啟用的既有白板需操作人員從已獨立驗證的完整歷史來源準備證據，例如事故前的一致性備份。從該來源取得白板 revision、本板水位，並以 `beginCommentHistoryDigest()`、`addCommentHistoryUpdate()` 從同一份可信來源計算精確的 Snapshot＋Journal 鏈摘要。依本板序號順序加入每筆 Journal payload 的 SHA-256；Snapshot 修訂、水位、state update 與 state vector 都參與計算。**不可由待補建的現存資料自行製作證據**；工具只能核對內容，無法自行證明證據的來源可信。現存 Journal MAX、重建的 Snapshot 或空投影都不能代替證據。沒有已驗證來源的白板保持未啟用。

證據檔格式為 JSON，頂層為 `{"version":1,"boards":[...]}`；每筆包含 `boardId`、`boardRevision`、`throughUpdateSeq` 和小寫 64 字元十六進位 `sha256`。證據只對同一白板、revision、Snapshot 及本板 Journal 有效；重新壓縮後需另有對應可信證據，勿把證據檔或備份加入 Git。

```powershell
npm run --silent comments:backfill --workspace api -- --board $Board --evidence $Evidence
npm run --silent comments:backfill --workspace api -- --board $Board --evidence $Evidence --apply --writers-stopped
npm run --silent comments:backfill --workspace api -- --all --evidence $Evidence --apply --writers-stopped
```

已啟用板對帳可以不提供外部證據。若有 `HISTORY_EVIDENCE_REQUIRED` 或 `HISTORY_EVIDENCE_MISMATCH`，保留原狀並另行核對備份；不要以現在的摘要覆蓋可信參照。

中止後保留 JSON 報告。`summary.lastReportedBoardId` 是最後已輸出的白板，並非安全的續跑起點。下次重新掃描全部未啟用板即可，已啟用板不會再次補建。`commit-unknown` 表示可能已提交，應先以單板唯讀對帳查明，再決定是否重跑；`unprocessed` 表示尚未完成。收到 SIGTERM 或 SIGINT 後，進行中的交易可能先完整結束。SIGKILL 可能使 JSON 未完整寫出，復原時應以 DB 已提交狀態為準。
