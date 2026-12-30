# 頁面、資源與 HTTP 錯誤處理

頁面入口由 `apps/web/src/features/errors/ResourceRouteGuard.tsx` 先以唯讀 API 確認主要資源；白板、專案白板／成員／編輯、團隊專案／成員及訂單明細皆適用。路徑不存在及資源 API 確認 404 時，共用原本的便利貼 404 畫面並保留網址。404 畫面與新增錯誤提示均使用既有 preferences／translations／t 提供繁中及英文。

| 情況／狀態 | 行為 |
| --- | --- |
| 路徑不存在，404 | HTTP 文件回傳 404，顯示共用 404 頁面 |
| 主要資源不存在、已刪除或私人資源隱藏存在性，API 404 | 顯示共用 404 頁面；不依失敗的列表查詢推定刪除 |
| 401 | 顯示登入提示，登入後返回已驗證的站內原路徑及查詢參數；拒絕外站、路徑穿越與登入循環 |
| 403 | 顯示無權限提示；讀取可用但管理權限不足的頁面，也不顯示管理表單 |
| 邀請 API 404／410 | 原區塊顯示邀請失效／已處理提示，提供查看最新邀請或請邀請人重發的下一步；不將整頁轉成 404 |
| 409 | 保留原頁與輸入，提示重新取得最新資料，沿用功能原有衝突確認流程 |
| 429 | 提示稍後重試；資源檢查遵守 `Retry-After` 秒數或 HTTP 日期，等待期間停用重試並抑制背景重查 |
| 500／502／503／504 | 顯示對應錯誤及手動重試入口；已開啟的內容不因暫時性錯誤卸載 |
| 斷網／連線失敗／瀏覽器逾時 | 分別提示，不捏造 HTTP 狀態碼；保留已開啟內容及未儲存輸入，恢復連線後可重新驗證 |
| 頭像／縮圖／留言等局部失敗 | 保留既有預設頭像、縮圖替代圖及區塊錯誤處理，不提升為整頁 404 |
| 有效空列表，200 | 保留原有空狀態，不顯示 404 |

主要資源在中繼資料通知、視窗重新聚焦或恢復連線時重新檢查。帳號變更、離開路徑及較新的請求會中止舊查詢，舊回應不可恢復已失效的頁面。白板既有的斷線暫存及重新授權機制保留；已確認 401／403／404 時不繼續呈現受保護內容。

本次不改動資料庫及 API 授權規則。邀請 API 既有隱藏存在性的 404 保留，前端也支援 410；不將未知身分或未知邀請改成可洩漏存在性的回應。也不更改代理伺服器原有 502／503／504 語意。

**文件與 API 狀態不同：**動態頁面仍是 SPA 文件入口，已存在的 `/workflows/:id` 等路徑文件可回 200，隨後的資源 API 才回 401／403／404 等狀態。切換錯誤畫面不會改寫已送達的文件狀態。未知路徑的文件 404 維持先前的 Vite／Nginx 修正；本次未加入動態資源的伺服器端 HTML 渲染。

驗證指令（專案根目錄）：

```powershell
npm run test:error-states
npm run test:error-states:browser
npm run test:page-status
node apps/web/test/browser/not-found.browser.mjs
npm run check
npm run build
```

瀏覽器測試以隔離 HTTP 模擬覆蓋兩種語言、七種資源頁 404、401 返回網址、403 管理限制、409／429、500／502／503／504、斷網、重試成功、等待期間背景事件、未儲存輸入保留與手機寬度。不會建立帳號、修改白板或寫入使用者資料庫；不等同正式環境與真實多帳號資料庫驗收。

## English

Resource pages verify their primary resource through read-only APIs. A confirmed resource 404 uses the existing sticky-note error page. Authentication and authorization failures remain distinct. Temporary server and network failures keep mounted content and unsaved input; retries never replay writes. Invitation 404/410 failures remain inside the invitation section. Existing privacy-preserving invitation API statuses, image fallbacks, local error states and valid empty lists are retained.

Document and API status codes remain independent: valid SPA route documents may return 200 before a resource API returns 404. This change does not add server-rendered resource documents. Tests use isolated mock responses, not the user's database or a live deployment.
