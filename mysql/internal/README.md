# MySQL 內部維護區

本頁供修改資料庫結構的人使用。組員安裝、更新、備份與還原請看[操作手冊](../../docs/DATABASE_MIGRATION_GUIDE.md)。目前目標是 `V4.2-S14` 修訂 017。全新安裝與已登記來源升級完成後，必須符合相同的 [Schema Contract](schema/s14-contract.json)。

## Migration 版本管理

先對照主線及目前分支的 [migrations.json](migrations.json)。歷史 007／008 各含不同分支的項目，依完整 ID 與相依順序辨識。新增本機修訂時版號必須遞增，不能沿用已發布的編號或修改其內容。

| 修訂與 SQL | Migration ID | 依賴 | 新增內容 |
| --- | --- | --- | --- |
| [013](../migrations/013_comment_notifications.sql) | `v42.s14.comment-notifications.v1` | `v42.s10.account-password-resets` | `comment_notifications` |
| [014](../migrations/014_onboarding.sql) | `v42.s14.onboarding.v1` | `v42.s14.comment-notifications.v1` | `user_accounts.onboarding_stage` |
| [015](../migrations/015_sharing_notifications.sql) | `v42.s14.sharing-notifications.v2` | `v42.s14.onboarding.v1` | `notifications`、`board_access_requests` |

016：`v42.s14.password-reset-protection.v1`，依賴 `v42.s14.sharing-notifications.v2`，新增 `account_password_reset_quotas` 及兩個可空寄送欄位。前後契約、完整舊 token 表定義登記於清單；不改寫既有 SQL。操作與復原見[密碼重設防濫用](../../docs/password-reset-protection.md)。

017：`v42.s14.project-invitations.v1`，依賴 `v42.s14.password-reset-protection.v1`，僅新增空的 `project_invitations`。保留原有專案成員及白板規則；不變更既有欄位、索引、約束或歷史 Migration。完成前須停寫、在專案外備份並於隔離實例還原演練，失敗時保留備份與原庫，由維護者判斷續作；不可手動重播此 SQL。

**區分兩種校驗碼。** [清單驗證器](../../scripts/database/migration-manifest.mjs)只把 SQL 的 CRLF 轉成 LF，再計算整份檔案的 SHA-256，連註解也納入。契約則由 [`checksumFor`](../../apps/api/src/schemaContract.js)依 `version` 與移除各表 `source` 後的 `tables` 計算。`schema_migrations` 只保留一筆版本、契約校驗碼與套用時間，不能填入 SQL 檔案的 SHA-256。

## S14 個人開發庫升級登記

`migrations` 是檔案清單。只有另行加入 `localUpgrades` 的 S14 修訂可以進入本機升級計畫。已發布 SQL 只讀，先前 001～012 不可重播。每次新增修訂時，保留唯一 `id`、`path`、`dependsOn` 和 SQL 正規化後的 `sha256`，並登記下列資料。

- `from` 和 `to` 使用前後兩版 Contract 的 `checksumFor`，與檔案 SHA-256 分開。各版連成單一路徑，下一筆必須依賴上一筆。
- `addedTables` 只列新增表。更動欄位、索引、外鍵或刪除整表時，將整張表的上版 Contract 存入 `previousTables`，各筆格式是 `{position, table}`，位置從 0 開始。工具由新版反推每一版並重新計算校驗碼。
- `renames` 使用 `{table, from, to}` 明列欄位新舊名稱。沒有登記時，舊欄消失加上新欄出現一律視為高風險。
- 新版本使用已審查、單一 `SQL SECURITY INVOKER` 程序的 SQL，格式參考 015。已發布的 014 導覽欄位採固定 ALTER，由本機工具驗證結構後更新版本。舊 S22 來源由 `legacySharingChecksum` 識別，只補齊該欄位。保留同連線具名鎖、來源與目標完整檢查、錯誤處理及精確的 Ledger 更新條件。不要依賴文字過濾取代 SQL 人工審查。

### 修改時一起檢查

1. 保存上版定義，再更新契約內的 `ddl`、`columns`、`indexes`、`foreignKeys` 及 `checks`。核對相關 API、權限、前端、匯入匯出與 [Seed](../../seeds/seed-data-import.md)。[差異檢查](../../scripts/database/schema-diff.mjs)僅供判斷風險，不能直接產生更新 SQL。
2. 同步維護 [ERD](../../docs/DATABASE_ARCHITECTURE.md#s14-實體關聯)、主鍵表及[來源版本表](../../docs/DATABASE_MIGRATION_GUIDE.md#開發者如何提交結構異動)。`db:check` 會比對 ERD 的表名、父子表與外鍵名稱，關聯的可空性與筆數要另核對欄位及唯一索引。
3. 執行 `npm run db:generate`。它會先驗證清單及 ERD，再產生[全新安裝 SQL](../S14_全新資料庫初始化.sql)。Migration、清單、契約與文件都需要自行維護。執行[團隊檢查與隔離測試](../../AGENTS.md#組員操作與驗收)，確認原始列、二進位資料、改名映射、外鍵及重跑結果。
4. [本機套用程式](../../scripts/database/local-upgrade.mjs)逐版比對原欄位內容及筆數。新增表應為空。若需要回填、刪除或重建，先規劃可獨立驗證的分階段移轉，保留原始資料與復原方法。不要為了讓比對通過而略過資料校驗。

## 隔離工具

以下是 [db.mjs](../../scripts/database/db.mjs) 的明確目標模式，僅用於獨立 MySQL 8.4 測試環境。指定 `--target` 時讀取程序環境，名稱須符合 `MYSQL_DATABASE`，主機須為 `127.0.0.1`，埠須在 1024～65535 且不可為 3306。請先確認實例用途，非 3306 也可能是共用服務。

| 指令 | 行為與限制 |
| --- | --- |
| `db:setup`、`db:init` | 指定目標而不帶 `--apply` 時只列計畫。初始化需核對計畫 ID、`--confirm`、`--writers-stopped` 及專案外的 `--journal`。中斷續作只適用同一實例、同一契約且沒有業務資料的受支援狀態。 |
| `db:backup`、`db:verify` | 備份指定專案外的新檔案、停寫及確認目標。若要驗證還原，需另備已還原的 `overdrive_restore_*`，再用 `--backup` 和 `--restore` 核對。 |
| `db:update -- --target=…` | 保留原有隔離模式，無法用來升級組員的個人庫。個人庫依手冊使用不帶參數的 `npm run db:update`。 |
