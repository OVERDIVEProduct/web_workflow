# PR #106 白板編輯鎖定測試

在專案根目錄執行。測試使用 Node.js 內建測試執行器、Playwright 的 Chromium 操作及 locator 斷言，沿用 Vite 和 mysql2。Playwright 原本由 mapping 瀏覽器測試選用，這裡將它列入 web 的開發相依套件。

```sh
npm ci
npm run test:board-lock
npm run test:board-lock:mysql
npm run check
```

若本機沒有 /usr/bin/chromium，設定 CHROME_PATH 指向 Chromium，或執行 `npx playwright install chromium` 安裝 Playwright 對應版本。單獨重跑可用 `npm run test:board-lock -- board-lock-copy` 或 `npm run test:board-lock:mysql -- board-lock-live`。請依序執行，避免多個 Chromium 同時爭用 CPU 影響同步時序。

## 測試範圍

| Node.js 檔案 | 主要驗證 |
| --- | --- |
| board-lock.browser.mjs | 鎖定生命週期、移動、拉線、快捷鍵、縮放、平移、分頁、重新整理、切換白板及模擬角色 |
| board-lock-comments.browser.mjs | Markdown、篩選、分頁、IndexedDB 圖形不變 |
| board-lock-copy.browser.mjs | 另存、重複點擊、409 重試、匯入內容隔離 |
| board-lock-settings.browser.mjs | 設定驗證、唯讀、預覽、釘選與延遲寫入 |
| board-lock-templates.browser.mjs | 六種範本、群組、插入、過期按鈕、複製貼上與 Yjs 版本 |
| board-lock-tools.browser.mjs | 輸入法、便條紙、圖形、連線、復原重做、留言、匯出入與八種權限情境 |
| board-lock-execute.browser.mjs | Owner 鎖定後執行手動觸發至輸出、歷程、匯出及 MySQL 快照 |
| board-lock-live.browser.mjs | 多人同步、留言、斷線重連、編輯衝突、角色變更、範本與持久化 |
| board-lock-support.mjs | 請求隔離、Yjs peer 與模擬儲存回執 |
| board-lock-support.mjs、board-lock-run.mjs | 呼叫 board-lock-db.mjs 並管理隔離服務 |

## 權限和儲存狀態的驗收依據

工具列測試在鎖定和解除鎖定後都檢查下列狀態。依據為 WorkflowEditor.tsx 的 canExecute、canManageSharing 與 EditorChrome.tsx 的 sharingVerified。表中列的是正式前端按鈕狀態。

| 身分或條件 | 分享 | Execute Workflow |
| --- | --- | --- |
| Owner 且分享 API 驗證帳號成功 | 可用 | 可用 |
| Owner 但分享 API 拒絕 | 不顯示 | 可用 |
| Editor | 不顯示 | 可用 |
| 有 projectId 或 directTeamId 的 Guest Editor | 不顯示 | 可用 |
| 無上述兩者的 Guest Editor | 不顯示 | 停用 |
| Viewer 或 Guest Viewer | 不顯示 | 停用 |

board-lock-live.browser.mjs 會檢查白板的儲存狀態。收到 Yjs 同步回覆後，還需取得同一連線的有效儲存回執，且不能有待確認的更動。若失敗，查看 Board readiness 的節點數、同步回覆、確認請求、回執與 WebSocket 關閉代碼。updates 只統計一般 Yjs 更新幀，不含同步握手中的資料。

board-lock-access.browser.mjs 以 Viewer 身分讀取最新版本後送出有實際位移的 PUT。先核對圖形、留言、白板與模組版本、工作流程、Yjs 日誌、快照及留言投影，再檢查 HTTP 403。即使資料未變，HTTP 500 仍算失敗。

## 隔離及限制

- 本機組使用 127.0.0.1 的 5196 埠。正式路由已拒絕 demo 和 local-*。board-lock-local.mjs 僅對測試 Vite 伺服器替換入口，並在記憶體中讓編輯器透過現有 boardMode 判斷本機文件。board-lock-entry.tsx 提供路由和頁首。範本案例使用模擬授權。這些結果僅表示測試入口的行為。
- MySQL 組需要本機 Docker 和 mysql:8.4。每次新建容器，資料目錄使用 tmpfs，隨機密碼與動態連接埠僅限 loopback。只向新容器輸入 S13 初始化 SQL。主 API、執行 API 及 Vite 分別使用 18787、13001、5198，需保持可用。結束時只停止本次建立的程序及容器。請勿指向現有服務。
- 兩組測試只需 Node.js、專案套件和 Chromium。MySQL 組另需 Docker，兩組均無需安裝 Python。
- 以 Node.js 最後的測試統計為準。個別步驟印出的 PASS 只說明已完成的檢查，整支測試仍可能在後續斷言失敗。
