# Issue #105 新手導覽與 Windows 驗收

## 本機資料庫

已有個人開發庫時，先在專案根目錄執行 `npm.cmd run db:status:local`。確認實例和待更新項目、停止所有寫入後，再依[組員操作手冊](DATABASE_MIGRATION_GUIDE.md#檢查與更新個人開發庫)執行 `npm.cmd run db:update`。全新空庫依[初始化步驟](DATABASE_MIGRATION_GUIDE.md#全新安裝)一次安裝到 015。

新手導覽沿用已發布的 014，新增可空的 `user_accounts.onboarding_stage`。從主線 014 升級到 015 保留導覽進度。舊 S22 分享版 014 只補導覽欄位。若欄位已建立但版本紀錄中斷，只有工具核對完整結構並顯示「僅補登版本」時才能依提示續作。勿手動執行 ALTER。

舊入口 `node scripts/database/onboarding.mjs overdrive plan` 和 `apply` 仍可使用，分別對應唯讀檢查與完整個人庫更新，範圍包括所有必要修訂。套用前需先備份與完成隔離還原演練。若同時設定 `MYSQL_TCP_PORT` 與 `MYSQL_PORT`，兩者必須一致。

## 狀態與驗收

GET / PUT `/api/account/onboarding?account=<登入帳號 ID>` 依 Cookie 驗證帳號。PUT 只接受當前階段名稱或 skip，不能任意指定進度。建立白板成功的交易負責從 waiting 進入 editor。舊帳號維持 NULL。新建白板使用現有 metadata_json.creationMode 區分 n8n 和範本來源，缺少來源的白板只介紹實際可用的一般工具。

1. 舊帳號進總覽應無導覽。用新 Email 註冊，進入總覽看 7 步。中途重整應從該階段第一步開始。完成後留在總覽，狀態從 home 變成 create。
2. 自行開啟建立白板。按 Esc 暫停，再關閉並重開視窗。走完 5 步，確認名稱、模式不變且未自動建立，狀態為 waiting。選「範本選擇」後須輸入名稱、按下一步才進入範本清單。
3. 建立 n8n 白板後等同步完成，查看編輯器與節點、執行按鈕。完成後狀態為 done。重新登入、跨瀏覽器確認不重播。用另一帳號驗收心智圖或流程圖，不應介紹 Execute Workflow。
4. 首頁或建立白板導覽按 Skip 後，建立白板時不再顯示該組導覽，成功建立後仍會出現編輯器導覽。編輯器按 Skip 後不再顯示編輯器導覽，並保留首頁組完成或略過的紀錄。既有 skipped 維持全部略過，done 維持完成。狀態跨瀏覽器保存。中途離開不會自動 Skip。用邀請連結進入時不應跳轉。
5. 調整視窗大小及工具列方向，確認高亮跟隨，結束後可正常編輯、留言、分享及預覽。只讀者不可編輯。

瀏覽器自動測試使用專案現有 Playwright。於 apps/web 執行 `npm run dev -- --port 5195`，另一視窗在根目錄設定 CHROMIUM_PATH 指向本機 Chromium 或 Chrome，再執行 `node apps/web/test/browser/onboarding.browser.mjs`。測試使用模擬帳號 API 與協作傳輸。資料庫測試沿用 s14Database.mysql.test.js 隔離環境變數，執行 `node --test apps/api/test/onboarding.mysql.test.js`。
