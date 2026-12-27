# 用 Webhook 觸發白板工作流程

要在固定時間啟動，請改用[排程觸發節點](schedule-trigger.md)。每個流程只有一個起點。從 Webhook 換成排程會清除該白板的舊網址及驗證設定，切回 Webhook 後須重新設定呼叫端。若只想暫停接收，請使用「停用」以保留原網址。

## 建立與啟用

登入會員帳號，開啟自己擁有或具內部編輯權限的白板。每張白板的工作流程只能有一個起點。若已有「手動觸發節點」，先在測試副本中移除它，再連接新起點。

| 想試的功能 | 連接方式 | 如何確認 |
| --- | --- | --- |
| 外部系統通知白板 | Webhook 觸發節點 → Set → Output | 送出一筆附驗證標頭的請求，檢查 Output 收到的欄位 |
| 收到通知後轉發 Discord | Webhook 觸發節點 → Set → Discord 通知 | 先設定[個人 Discord 連線](discord-notifications.md)，再以測試資料確認送達 |

1. 開啟節點設定並儲存。按「執行工作流程」可以先用範例事件測試。下游節點仍會實際執行，請先檢查 HTTP Request 與 Discord 通知的目的地。
2. 等待白板確認儲存，點上方「自動觸發」。第一次可保留空白路徑與預設憑證，直接按「啟用」。也可以先填入 `shop-orders`，從「管理憑證」建立具名金鑰，再選擇要使用的憑證。系統會確認 MySQL 已儲存的版本。若包含對外寫入，請核對傳送目的地，再確認允許自動執行。
3. 在「自動觸發」按「重新整理」看狀態。在協作執行清單開啟該次結果，可查看各節點的輸入、輸出及錯誤。具白板閱讀權限者也能看結果。
4. 測完按「暫停」。暫停期間請求會收到 404，系統不會代收。按「重新啟用」可沿用原網址和金鑰。修改執行節點設定或接線後會自動暫停，請核對內容再重新啟用。單純拖曳節點不會暫停。匯入 JSON 所建立的新白板預設未啟用。

本機草稿可試算。自動執行需要會員白板、執行服務與 MySQL。檢視者與外部協作者無法啟用或停用。啟用後不需保持網頁開啟，執行服務必須保持運作。

## 收件網址和金鑰

網址由目前的執行服務網域、`/api/webhooks/`、白板識別碼和路徑組成。自訂路徑限 1 至 64 個小寫英文字母、數字、連字號或底線，首尾須為英數字。路徑在同一資料庫中不可重複，暫停仍保留。請複製完整網址，單靠路徑無法啟動流程。

每張白板最多保存 8 組具名憑證，同一時間只接受選用的那一組。新增或換發時，請立即複製完整的 `Authorization: Bearer …` 標頭，關閉視窗後就無法再查看。若工具把標頭分成兩欄，名稱填 `Authorization`，值填 `Bearer`、一個空格及金鑰。使用 HTTPS，勿將金鑰放進網址、節點、共用白板、前端程式或版控。

| 操作 | 發送端需要更新什麼 |
| --- | --- |
| 暫停、重新啟用、重新啟動服務 | 網域、路徑及選用憑證相同時，不用更新 |
| 暫停後改路徑或更換網域 | 更新完整網址 |
| 新增備用憑證 | 使用中的金鑰不變。暫停、改選並重新啟用後才需更新驗證標頭 |
| 遺失金鑰或需要換發 | 在「管理憑證」按「重新產生」，舊金鑰立即失效。只需更新驗證標頭。其他編輯者要更換啟用者正在使用的金鑰時，請先暫停 |
| 刪除憑證 | 使用中的憑證須先暫停才能刪除。重新啟用前請核對選用的憑證 |
| 刪除起點、刪除白板或移動白板歸屬 | 清除原設定。重建後請重新設定並核對網址與新金鑰，復原節點不會還原憑證 |

## 測試資料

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
- HTTP 202 表示已接受，回應內有 `runId`。節點仍可能在後續執行時失敗，完成狀態請回白板查看。
- HTTP 401 請確認驗證標頭，404 請確認網址及啟用狀態，405 請核對 GET／POST，400、413、415 請確認 JSON、容量、內容類型。429 表示執行額滿，503 請檢查執行服務與 MySQL。

## 避免同一事件執行兩次

發送端為每個業務事件指定固定編號，例如 `Idempotency-Key: order-A001-paid`。也支援 `X-Event-ID`，兩者都有時優先採用前者。限 1 至 128 個可見 ASCII 字元，不含空白或逗號。使用不含個資的值。`X-Event-ID` 可供下游取用，`Idempotency-Key` 不會進入節點資料。

- 同一個事件重試時沿用原編號。相同編號、HTTP 方法、查詢參數和 JSON 內容會回傳 HTTP 202、原 `runId` 及 `duplicate: true`。不再執行節點。其他標頭與接收時間不參與比對。
- 同一編號搭配不同方法或資料會回 HTTP 409 `WEBHOOK_EVENT_CONFLICT`。不同事件要使用新編號，例如同一張訂單的付款和退款各有自己的編號。沒有提供編號時每次請求都會執行。
- 每個 Webhook 比對最近 256 筆帶編號的已受理事件，最長 24 小時。更早的編號可能再次執行。暫停、換發金鑰、改路徑或重啟執行服務不會重設這份紀錄。刪除設定後不再保留。已受理的流程即使後續失敗也不會自動重跑。

## 自動重試

1. 發送端可參考 [Node.js 發送範例](../scripts/examples/send-webhook.mjs)。電商後端須主動整合，OVERDRIVE 無法重送尚未抵達的請求。函式只送 JSON POST，從可信任的伺服器設定取得網址及不含 `Bearer ` 前綴的金鑰。每次最多等待 5 秒，遇到暫時網路錯誤、逾時或 429、502、503、504 時最多再試兩次。請勿在前端放入金鑰。
2. OVERDRIVE 在執行容量暫時額滿、資料庫交易死鎖或鎖等待逾時時，分別等 100、200 毫秒再試。尚未受理的忙碌請求不占用事件編號。仍無法受理時，請依回應檢查服務。
3. 外部事件啟動後，HTTP Request 的 GET／HEAD 可針對暫時網路錯誤或上述四種狀態重試。Discord 僅遇到明確限流的 429 才重試。兩者沿用原逾時限制並重新檢查權限，不會重跑整份流程。一般 HTTP 寫入及結果不明的 Discord 發送不自動重送。

發送範例和外送節點最多額外重試兩次，依次等 250、500 毫秒。若伺服器的 `Retry-After` 要求等更久則遵照指示，超過 2 秒或格式無效就停止自動重試。

```js
import { sendWebhook } from './scripts/examples/send-webhook.mjs';

// 在電商後端呼叫，重試時使用同一筆業務事件的固定編號。
const receipt = await sendWebhook({
  url: process.env.ORDER_WEBHOOK_URL,
  token: process.env.ORDER_WEBHOOK_TOKEN,
  eventId: 'order-A001-paid',
  body: { orderId: 'A001', amount: 8000 },
});
```

## 關閉瀏覽器後

- 啟用狀態存放在 MySQL。關閉瀏覽器後，外部系統仍能觸發工作流程。重啟執行服務後，可沿用原網址和驗證標頭。若暫時通道的網域已改變，請重新複製目前的網址。
- 收到請求和執行期間都會檢查啟用者的權限。若確認權限已撤銷，原啟用設定和金鑰會失效，即使恢復權限也須重新設定。若只是暫時查不到權限，當次執行會中止，原設定保留。
- 停用無法撤回已傳送至外部系統的請求。實際事件執行略過釘選測試資料。
- 若服務在受理後中斷，該筆紀錄可能停在排隊中。這項防護不保證外部系統完成操作。請先核對外部操作結果，再決定是否以新事件補送。

## 維護與測試

管理端點為 `/api/boards/{boardId}/trigger`，外部接收端點為 `/api/webhooks/{boardId}/{path}`，皆由 Vite 或 Nginx 轉送至執行服務。管理端沿用會員登入、來源限制與白板權限。舊版已啟用的網址和金鑰可沿用。請同步更新各執行服務與白板 API，避免混用新舊版本。

沿用 `board_modules` 中的服務專用 `workflow-trigger` 保存路徑、啟用者、金鑰摘要、事件去重摘要及最近 8 筆觸發紀錄。完整結果沿用各執行程序的 RunStore，預設最多保存 30 分鐘，容量不足或服務重啟時可能提早失效。多實例部署須安排結果查詢連回實際執行的服務。無須修改資料表或重跑測試資料。

在專案根目錄執行下列測試。Chrome 測試需有 Playwright 可用的 Chromium，或以 `CHROME_PATH` 指向 Chrome。最後一項限具備 MySQL 8.4 工具的 Windows 環境，會自行建立隨機本機埠的暫時實例。

```powershell
node --test apps/worker/test/webhook-trigger.test.js apps/api/test/workflowTriggerInput.test.js apps/api/test/webhookAccess.test.js apps/api/test/webhookDelivery.test.js apps/api/test/webhookSender.test.js apps/api/test/discordConnections.test.js
node apps/web/test/browser/automatic-triggers.browser.mjs
node apps/web/test/browser/trigger-controls.browser.mjs
$env:S25_TRIGGERS_MYSQL_TEST = '1'
try { node --test apps/api/test/workflowTriggers.mysql.test.js }
finally { Remove-Item Env:S25_TRIGGERS_MYSQL_TEST -ErrorAction SilentlyContinue }
```
