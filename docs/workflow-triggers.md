# 用 Webhook 觸發白板工作流程

## 建立與啟用

登入會員帳號，開啟自己擁有或具內部編輯權限的白板。每張白板的工作流程只能有一個起點。若已有「手動觸發節點」，先在測試副本中移除它，再連接新起點。

| 想試的功能 | 連接方式 | 如何確認 |
| --- | --- | --- |
| 外部系統通知白板 | Webhook 觸發節點 → Set → Output | 送出一筆附驗證標頭的請求，檢查 Output 收到的欄位 |
| 收到通知後轉發 Discord | Webhook 觸發節點 → Set → Discord 通知 | 先設定[個人 Discord 連線](discord-notifications.md)，再以測試資料確認送達 |

1. 開啟節點設定並儲存。按「執行工作流程」可以先用範例事件測試。下游節點仍會實際執行，請先檢查 HTTP Request 與 Discord 通知的目的地。
2. 等待白板確認儲存，點上方「自動觸發」→「啟用」。系統會確認 MySQL 保存的版本。流程若包含對外寫入，還需要確認是否允許後續每次執行時送出請求。
3. 在「自動觸發」按「重新整理」看狀態。在協作執行清單開啟該次結果，可查看各節點的輸入、輸出及錯誤。具白板閱讀權限者也能看結果。
4. 測完按「停用」。修改執行節點資料、刪除起點、變更連線或移動白板歸屬後，須重新啟用。單純拖曳節點不會停用。匯入 JSON 所建立的新白板預設未啟用。

本機草稿可試算。自動執行需要會員白板、執行服務與 MySQL。檢視者與外部協作者無法啟用或停用。啟用後不需保持網頁開啟，執行服務必須保持運作。

## Webhook

選擇 GET 或 POST。啟用後，請立即複製專屬網址以及完整的 `Authorization: Bearer …` 標頭到呼叫端的安全設定。關閉視窗或重新整理後便無法再次查看金鑰。遺失時請停用、重新啟用並更新呼叫端的網址與金鑰。對外連線請使用 HTTPS，勿把金鑰加在網址、節點、共用白板或版控中。

可在 API 測試工具使用 POST、`Content-Type: application/json` 及上述驗證標頭，於專屬網址後附加 `?district=DaAn`。再加上 `X-Event-Id: demo-001` 標頭，使用以下測試資料。

```json
{"station":"捷運大安站","available_rent_bikes":8}
```

| Set 取值表達式 | 範例輸出 |
| --- | --- |
| `{{$json.body.station}}` | 捷運大安站 |
| `{{$json.body.available_rent_bikes}}` | 8 |
| `{{$json.query.district}}` | DaAn |
| `{{$json.method}}` | POST |
| `{{$json.headers["x-event-id"]}}` | demo-001 |

若要傳到 Discord，可將前兩個 Set 欄位命名為 `station`、`bikes`，在 Discord 內容輸入 `{{$json.station}} 目前可借 {{$json.bikes}} 輛`。建議保留 Set 到 Output 的另一條線，方便比對。

- GET 不接受請求本文，`body` 為 `null`。POST 接受 JSON 物件或陣列，上限 128,000 bytes。重複的查詢參數會成為陣列。
- 事件也提供 `receivedAt` 和 `headers`，包含部分標準標頭與經篩選的 `x-` 標頭，排除驗證及 Cookie 等欄位。**JSON 內容會進入執行結果**，請勿傳送密碼、金鑰、個資或機密。
- HTTP 202 表示已接受，回應內有 `runId`。完成狀態請回白板查看。每次有效請求都會觸發，呼叫端重送可能再次執行。
- HTTP 401 請確認驗證標頭，404 請確認網址及啟用狀態，405 請核對 GET／POST，400、413、415 請確認 JSON、容量、內容類型。429 表示執行額滿，503 請檢查執行服務與 MySQL。

## 關閉瀏覽器後

- 啟用狀態存放在 MySQL。關閉瀏覽器後，外部系統仍能觸發工作流程。重啟執行服務後，可沿用原網址和驗證標頭。若暫時通道的網域已改變，請重新複製目前的網址。
- 每次收到請求都會重新檢查啟用者的權限，偵測到撤權會停用。停用無法撤回已傳送至外部系統的請求。實際事件執行略過釘選測試資料。
- 系統只會記錄通過驗證和格式檢查的請求。若伺服器在執行途中關閉，該筆紀錄可能停在排隊中。服務恢復後請先確認外部操作結果，再決定是否重送。

## 維護與測試

會員管理端點為 `/api/boards/{boardId}/trigger`，外部接收端點為 `/api/webhooks/{boardId}/{activationId}`，皆由 Vite 或 Nginx 轉送至執行服務。管理端沿用會員登入、來源限制與白板權限。`board_modules` 中的服務專用 `workflow-trigger` 保存啟用者、金鑰摘要及本次啟用最近 8 筆紀錄。停用時清空該狀態。完整結果沿用各執行程序的 RunStore，預設最多保存 30 分鐘，容量不足或服務重啟時可能提早失效。多實例部署須安排結果查詢連回實際執行的服務。無須修改資料表或重跑測試資料。

在專案根目錄執行下列測試。Chrome 測試需有 Playwright 可用的 Chromium，或以 `CHROME_PATH` 指向 Chrome。最後一項限具備 MySQL 8.4 工具的 Windows 環境，會自行建立隨機本機埠的暫時實例。

```powershell
node --test apps/worker/test/webhook-trigger.test.js apps/api/test/workflowTriggerInput.test.js
node apps/web/test/browser/automatic-triggers.browser.mjs
node apps/web/test/browser/trigger-controls.browser.mjs
$env:S25_TRIGGERS_MYSQL_TEST = '1'
try { node --test apps/api/test/workflowTriggers.mysql.test.js }
finally { Remove-Item Env:S25_TRIGGERS_MYSQL_TEST -ErrorAction SilentlyContinue }
```
