# 專案開發指引

在本專案建立或修改任何檔案前，先查閱以下三份規格，再依任務範圍執行：

- [切版與頁面規格](docs/page-typesetting.md)
- [Codex 介面實作規格](docs/OVERDRIVE-codex-spec.md)
- [OVERDRIVE 樣式規格](docs/OVERDRIVE-style-spec.md)

新增或修改頁面及元件時，依切版規格確認版面與互動，依兩份 OVERDRIVE 規格確認樣式、元件狀態及驗收條件。

## 資料庫開發與版本管理

- S13 Schema Contract 位於 mysql/internal/schema。正式 SQL 只發布由該契約產生的兩個帶版號入口，保留原作者的舊 SQL 及相容文件。
- 資料庫異動需同步更新 Migration、固定唯一 ID／依賴／校驗碼、新版 Schema Contract、兩份正式 SQL、ERD、測試及技術手冊。不要重用版號或改寫已發布 Migration。舊實例的 Ledger 是實際升級紀錄，不用檔名的數字判定。
- 修改後執行 npm run db:generate、npm run db:check、npm run check 及相關隔離資料庫驗收。npm run check 自動驗證 Migration 校驗碼及 SQL、ERD 一致性。
- 升級前先停寫、確認目標、取得可還原備份並核對唯讀計畫。未知結構或需人工身分映射時停止；不得以刪表／清庫處理。
- 參閱 [資料庫操作說明](docs/DATABASE_ARCHITECTURE.md) 與 [Migration 版本管理](docs/DATABASE_ARCHITECTURE.md)。
