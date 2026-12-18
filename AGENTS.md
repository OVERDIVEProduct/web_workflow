# 專案開發指引

在本專案建立或修改任何檔案前，先查閱以下三份規格，再依任務範圍執行：

- [切版與頁面規格](docs/page-typesetting.md)
- [Codex 介面實作規格](docs/OVERDRIVE-codex-spec.md)
- [OVERDRIVE 樣式規格](docs/OVERDRIVE-style-spec.md)

新增或修改頁面及元件時，依切版規格確認版面與互動，依兩份 OVERDRIVE 規格確認樣式、元件狀態及驗收條件。

## 資料庫開發與版本管理

- 現行全新安裝以 S14 Schema Contract 與 `mysql/S14_全新資料庫初始化.sql` 為準；S14 不提供舊庫自動升級。結構、操作與檔案用途見 [資料庫架構與操作](docs/DATABASE_ARCHITECTURE.md)。
- S04～S13 的執行期契約及升級工具已退場；已發布 Migration 的原文和校驗清單只供追溯，不是 S14 安裝入口。
- 資料庫異動須同步更新 Migration、固定唯一 ID／依賴／校驗碼、新版 Contract、正式 SQL、ERD、測試與操作說明；不得重用版號或改寫已發布 Migration。
- 修改後執行 `npm run db:generate`、`npm run db:check`、`npm run check` 及相關隔離 MySQL 驗收。升級前須停寫、核對目標與唯讀計畫，並驗證備份可還原；未知結構或需人工身分映射時停止，不以刪表或清庫處理。
