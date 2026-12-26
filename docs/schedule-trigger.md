# 排程觸發節點

想每天早上 9 點整理站點資料，可在會員白板放入「排程觸發節點」，選擇每日、09:00、`Asia/Taipei`，再連接資料來源與輸出節點。啟用後，關閉網頁仍能執行，前提是執行服務和 MySQL 都在運作。

## 先做一次不連外的測試

1. 用擁有者或內部編輯者帳號開啟一張新的會員白板。每個工作流程只能有一個起點，已有手動觸發節點時可先用白板副本練習。
2. 連接「排程觸發節點 → Set → Output」。在 Set 加入欄位，分別以 `{{$json.scheduledAt}}` 和 `{{$json.timeZone}}` 取得預定執行時間與時區。
3. 設定每隔 1 分鐘，時區選擇 `Asia/Taipei`，儲存並等候白板確認已同步。按「執行工作流程」可用當下時間試跑一次，排程開關維持原狀。試跑會實際執行下游節點，請先核對目的地。
4. 從白板上方開啟「自動觸發」，按「啟用」，記下下次執行時間。若包含 POST、PUT、PATCH、DELETE 等 HTTP 寫入或 Discord 通知，需額外確認授權。
5. 關閉分頁，等下次執行時間過後再開同一張白板。從「自動觸發」查看觸發紀錄，從協作執行清單查看 Output。自動執行會略過釘選的測試資料。
6. 測完請按「停用」。這會清除本次啟用的觸發紀錄，已送出的外部請求無法撤回。

## 執行時間與權限

| 設定 | 行為 |
| --- | --- |
| 每隔幾分鐘或小時 | 預設每 15 分鐘，從啟用時刻開始計算，間隔為正整數。 |
| 每日、每週、每月 | 使用指定時區的當地時間。當月無指定日期或夏令時間跳過該時刻時略過。當地時間重複出現時只採用第一次。 |
| 執行時間預覽 | 編輯時預估如果現在啟用的首次時間。實際下次時間以「自動觸發」顯示為準。 |
| 管理排程 | 僅擁有者與內部編輯者可用。外部協作者、檢視者無法管理。已有白板讀取權限者可查看協作執行結果。 |
| 重新啟用 | 修改執行節點資料、連線、白板歸屬或偵測到啟用者失去權限後，須重新啟用。單純移動節點不影響排程。匯入新白板只帶入設定。 |

## 搭配 Discord

將 [Discord 通知](discord-notifications.md) 接在資料整理節點後面。啟用者須選用自己有權使用的連線。選擇全體或線上成員時，請核對確認視窗中的 `@everyone` 或 `@here`。關閉網頁後仍可能傳送通知，測完請停用。定時執行不套用外部 Webhook 專用的重試規則。

同一白板不能同時用排程和 [Webhook](workflow-triggers.md) 啟動。更換起點後，請重新確認下游設定並啟用。若需保留原本的 Webhook 網址和金鑰，請另建白板測試排程。

## 維護與限制

- Vite 與 Nginx 將 `GET`、`POST /api/boards/{boardId}/schedule` 轉交 execution。啟用會核對登入、來源、權限、白板與流程版本。若提示版本變更，請重新整理並核對新設定後再操作。
- 既有 `board_modules` 的 `workflow-trigger` 保存啟用狀態、下次時間與最近 8 筆觸發紀錄，不會放進可編輯的白板內容。無須變更結構或重跑測試資料。完整結果沿用各程序的 RunStore，重啟或容量不足可能提前失效。
- 服務啟動時載入排程。離線跨過多個時段，恢復後合併執行一次，之後回到原週期。若無法讀取排程，檢查 execution 的 `trigger.restore_error`、`trigger.schedule_error`。若紀錄未更新，檢查 `trigger.history_error`。
- 執行服務先鎖定白板並在交易內更新下次時間，才啟動本次工作。同一個時段由一個程序領取。額滿或在領取後意外終止，該次不保證重跑。不同時段的工作可能重疊，對外寫入請自行確認重複處理風險。
- 建議以單一 execution 程序示範。服務只在啟動時掃描一次，已運行的其他程序不會即時接管新建排程。多程序下查詢完整結果須連回持有該次結果的服務。

## 開發驗證

在專案根目錄執行。瀏覽器測試需要 Playwright 可用的 Chromium，或以 `CHROME_PATH` 指定 Chrome。最後一項需要 Windows 的 MySQL 8.4 工具，測試自行建立獨立暫時實例，包含實際等待一分鐘的排程。

```powershell
node --test apps/worker/test/schedule-trigger.test.js apps/worker/test/trigger-schedule.test.js apps/api/test/scheduleState.test.js
node apps/web/test/browser/schedule-trigger.browser.mjs
node apps/web/test/browser/schedule-controls.browser.mjs
$env:SCHEDULE_MYSQL_TEST = '1'
try { node --test apps/api/test/workflowSchedules.mysql.test.js }
finally { Remove-Item Env:SCHEDULE_MYSQL_TEST -ErrorAction SilentlyContinue }
```
