# 專案開發指引

在本專案建立或修改任何檔案前，先查閱以下三份規格，再依任務範圍執行：

- [切版與頁面規格](docs/page-typesetting.md)
- [Codex 介面實作規格](docs/OVERDRIVE-codex-spec.md)
- [OVERDRIVE 樣式規格](docs/OVERDRIVE-style-spec.md)

新增或修改頁面及元件時，依切版規格確認版面與互動，依兩份 OVERDRIVE 規格確認樣式、元件狀態及驗收條件。

## 中英文介面與 i18n

- 新增、修改或維護任何功能時，所有新增的使用者可見文字都必須同時提供繁體中文及英文；不得只補中文、在元件中寫死介面文字，或留下待翻譯的暫用文字。按鈕、提示、錯誤訊息、確認視窗、空狀態及無障礙名稱等介面文字皆適用。
- 沿用既有 i18n 架構：語言設定透過 `apps/web/src/features/preferences/preferences.ts` 的 `usePreferences()` 取得（`zh-TW` 或 `en`），所有翻譯集中維護於 `apps/web/src/features/preferences/translations.ts`，並使用既有 `t(language, key, params?)` 函式。不得新增翻譯套件、元件自己的翻譯字典或另一套語言切換機制。
- 翻譯 key 須具語意、容易辨識；同一功能採一致命名。新增 key 前先查找並重用既有 key；確認需要新增時，須在繁體中文與英文翻譯物件各新增一次，且不得重複建立 object property。
- 繁體中文使用台灣常用語及產品介面用語；英文使用自然、符合 SaaS 產品介面的表達。相同功能在不同頁面沿用一致用詞，避免逐字翻譯造成不自然文案。
- 動態文字、變數、數量及使用者資料須保留原有邏輯，使用既有翻譯函式的參數代入方式，並確認兩種語言下皆能正確呈現。日期、時間及數量格式沿用專案既有語言設定處理。
- 新增頁面、元件、按鈕、表單、對話框或提示訊息，以及修改功能時新增的任何使用者可見文字，都須在同一功能開發中完成中英文翻譯。

## 資料庫開發與版本管理

- 現行全新安裝以 S14 Schema Contract 與 `mysql/S14_全新資料庫初始化.sql` 為準；S14 不提供舊庫自動升級。結構、操作與檔案用途見 [資料庫架構與操作](docs/DATABASE_ARCHITECTURE.md)。
- S04～S13 的執行期契約及升級工具已退場；已發布 Migration 的原文和校驗清單只供追溯，不是 S14 安裝入口。
- 資料庫異動須同步更新 Migration、固定唯一 ID／依賴／校驗碼、新版 Contract、正式 SQL、ERD、測試與操作說明；不得重用版號或改寫已發布 Migration。
- 修改後執行 `npm run db:generate`、`npm run db:check`、`npm run check` 及相關隔離 MySQL 驗收。升級前須停寫、核對目標與唯讀計畫，並驗證備份可還原；未知結構或需人工身分映射時停止，不以刪表或清庫處理。
