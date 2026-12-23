# 專案開發指引

在本專案建立或修改任何檔案前，先查閱以下三份規格，再依任務範圍執行：

- [切版與頁面規格](docs/page-typesetting.md)
- [Codex 介面實作規格](docs/OVERDRIVE-codex-spec.md)
- [OVERDRIVE 樣式規格](docs/OVERDRIVE-style-spec.md)

新增或修改頁面及元件時，依切版規格確認版面與互動，依兩份 OVERDRIVE 規格確認樣式、元件狀態及驗收條件。

## 資料庫開發與版本管理

修改 MySQL、安裝或升級流程前，先讀[資料庫架構與 ERD](docs/DATABASE_ARCHITECTURE.md)、[組員操作手冊](docs/DATABASE_MIGRATION_GUIDE.md)及[版本登記規格](mysql/internal/README.md)。以下規則適用於開發者與 AI。

### 結構異動

1. 先比對主線和分支的 `mysql/internal/migrations.json`、現行 Schema Contract 及實際讀寫程式。表、欄位、索引、外鍵與約束的新增、修改、改名、移除都要列出相依功能、資料影響與復原方式。
2. 在 `mysql/migrations/` 新增獨立 Migration，登記唯一版號、ID、依賴和 SQL 的 SHA-256。已發布檔案、ID 和校驗碼不可改寫。遇到編號衝突，保留已發布版，調整未發布版並驗證已套用舊分支的來源。
3. 所有支援的個人開發庫升級都走 `npm.cmd run db:update`。在 `localUpgrades` 登記前後契約校驗碼、新增表、受影響表的完整舊定義及明確的改名映射。禁止只依表數判斷、用差異自動產生 DDL 或另設功能專用更新入口。
4. 檢查既有資料的 NULL、長度、精度、範圍、唯一性、孤兒列及級聯影響。需要轉換時先保留來源，分階段回填、核對並切換讀寫。破壞性異動、未知結構或需人工身分映射時停止，另案審核，不放寬工具的拒絕條件。
5. 同步更新 `mysql/internal/schema/s14-contract.json`、ERD、讀寫程式、Seed 相容性、測試及操作與復原說明。`npm.cmd run db:generate` 只產生全新初始化 SQL，不手改產物。

### 組員操作與驗收

- 新建空庫才用 `mysql/S14_全新資料庫初始化.sql`。S04～S13 已退場，不重播歷史 SQL。個人開發庫先用 `npm.cmd run db:status:local` 唯讀檢查。`db:check` 不帶參數只檢查專案檔案。
- 只在本人核對主機、埠、庫名與 UUID，確認為支援的個人庫並停寫後，才可手動執行 `npm.cmd run db:update`。套用前必須完成專案外備份、獨立還原演練及本人再次確認。完成後複查狀態。中斷時維持停寫、保留備份，不清庫、刪卷、手改版本或用 Seed 重設。
- 不在安裝、啟動、Seed 或 CI 自動更新使用者的資料庫。測試只用隔離實例，不連正式或共用庫。不得提交密碼、憑證、`.env`、備份、還原紀錄、日誌或真實資料。
- 結構變更須執行 `npm.cmd run db:generate`、`npm.cmd run db:check`、`npm.cmd run check`、`npm.cmd run test:db:migration`、`npm.cmd run test:db:migration:mysql` 及相關隔離驗收。覆蓋全新安裝、各支援來源、重跑、中斷復原與舊資料比對。PR 列出來源與目標、風險、組員步驟、復原方法、實測結果及未驗證項目。

### 資料庫啟動檢查與錯誤提示

- `dev:local`、`dev:cloudflare` 必須在啟動服務及替換既有通道前，使用與 API 相符的連線設定唯讀檢查版本、校驗碼與實際結構。檢查未通過就停止啟動，保留 `stop:cloudflare` 的獨立清理功能。
- 使用繁體中文區分連線、帳密、權限、尚未初始化、版本落後、程式較舊與結構不符。只顯示能確認的版本和差異。禁止輸出密碼、憑證、原始 SQL、資料內容及驅動程式錯誤細節。
- 只有符合已登記升級路徑及來源結構的個人開發庫，才可提示檢查、停寫、手動升級、複查及重啟的指令。明示必須在套用前完成備份及還原演練。未知版本、結構異常或目標不明時，請先核對設定並聯絡維護者，不提示直接升級。
