# 綠界 AIO 測試環境

目前只提供官方 AIO 測試特店、信用卡一次付清及 NT$100 的後端測試商品。
不開通正式權益、不支援正式收款。Node.js 20+，沿用專案 MySQL 8.4 與既有會員 session。

## 1. 本機環境

1. 先完成會員資料表與既有登入功能。
2. 在未提交的根目錄 `.env.local` 填寫 MySQL 與下列後端設定。金鑰請從[官方測試介接資訊](https://developers.ecpay.com.tw/2856/)取得，不放進 `apps/web` 或任何 `VITE_` 變數。

```dotenv
ECPAY_ENABLED=true
ECPAY_ENV=stage
ECPAY_MERCHANT_ID=3002607
ECPAY_HASH_KEY=<官方 AIO 測試 HashKey>
ECPAY_HASH_IV=<官方 AIO 測試 HashIV>
ECPAY_RETURN_URL=https://<你的通知網域>/api/payments/ecpay/notify
APP_PUBLIC_URL=http://127.0.0.1:5173
```

`APP_PUBLIC_URL` 是瀏覽器實際開啟前端的 origin，包含協定及埠、不含路徑；localhost 與 127.0.0.1 不可混用。
建單 POST 會檢查 Origin，訂單只能由本人讀取。跨來源開發需搭配既有 Cookie/CORS 設定；建議前端和 API 都使用 127.0.0.1。

`scripts/start-local.ps1` 會載入根目錄 `.env` 及 `.env.local`；單獨執行 API 或 migration 時，Node 不會自動載入這些檔案。
以下以 Node 的 `--env-file` 明確載入根目錄環境檔，從專案根目錄執行：

```powershell
node --env-file=.env.local apps/api/scripts/migratePayments.js
```

這會在 `MYSQL_DATABASE` 指定的既有資料庫建立五張金流表，不刪除資料，也不自動更改會員表。
舊金流 SQL 保留於 `mysql/建立金流訂單資料表.sql`。S09 全新資料庫已由 `mysql/OVERDRIVE_V4.2_S13_全新資料庫初始化.sql` 建立五表；既有資料庫若缺少五表，請在 API 啟動前使用管理者帳號執行舊金流 Migration，並依 [S09 安裝與升級說明](S09_DATABASE.md) 登記版本。

## 2. 啟動與通知網址

本機開發可使用既有 `npm.cmd run dev:local`，或在不同終端機分別執行：

```powershell
node --env-file=.env.local apps/api/src/server.js
npm.cmd run dev
ngrok http 8787
```

ngrok 必須事先安裝及完成自己的帳號設定。把輸出的公開 HTTPS 網址加上 `/api/payments/ecpay/notify` 作為 ReturnURL，更新環境檔後重啟 API。
公開端點使用 HTTPS 443，不在 ReturnURL 指定 `:8787`。隧道需允許無瀏覽器的 POST，不可有 OAuth、驗證碼或瀏覽器警告攔截。
用假的通知 POST 應收到 `400` 和 `0|Error`，可用來確認路由可達；只有完整驗證並落庫成功的通知才會收到 `200` 和精確的 `1|OK`。

Tunnel 網址改變後需建立新付款嘗試，已建立的綠界交易仍使用原通知網址。

登入後前往「設定 → 測試付款」，或開啟 `http://127.0.0.1:5173/payment-test`。
建立訂單後按「前往綠界付款」，由瀏覽器表單 POST 至官方 stage 網址。
初版不設定 OrderResultURL，以保留綠界錯誤訊息；完成付款後按「返回商店」查看本站訂單。
付款頁前往或返回不會自行更新付款成功。

## 3. Docker 與受保護的網站入口

- 新 MySQL volume 會在會員表之後初始化金流資料表。既有 volume 不會重新執行初始化 SQL。
- 既有資料庫先維持 `ECPAY_ENABLED=false`，停止 API／Execution 及其他寫入者，先備份並由管理者安裝缺少的金流表、完成 S09 Schema 驗證與版本登記，再啟動 API。S09 API 不會在缺表時啟動，因此不要依賴 `exec api` 來修復尚未就緒的資料庫。
- Compose 只把金流環境變數傳給 API，不傳給前端 build。
- Docker gateway 的通知路徑是 `/backend/api/payments/ecpay/notify`，與直接轉發 8787 的路徑不同。
- 原本的 ngrok endpoint 有 Google OAuth，綠界無法登入。保留網站的 OAuth，將 `infra/ngrok-payments-endpoint.example.yaml` 的通知 endpoint 合併到未提交的 `infra/secrets/ngrok-endpoint.yaml`，使用另一個已配置的網域。
- Compose 的 ngrok 以 `start --all` 啟動設定檔中的端點。通知端點只允許對指定通知路徑 POST；不開放其他網站或 API 路徑。若 ngrok 方案無法同時使用兩個端點，可先用本機直通 API 的方式測試。
- 通知端點不得配置 Google OAuth。其真實性以完整 CheckMacValue、商店、訂單及金額檢查驗證。

## 4. 資料與狀態

`catalog.js` 是可信測試商品來源，單價 100、數量固定 1；建單拒絕前端傳入價格。
前端的建單冪等鍵只代表同一個建單操作，價格快照及付款紀錄全在 MySQL。

- `POST /api/orders`：已登入、JSON `{ "productId": "test-product-001", "quantity": 1 }`，附 `Idempotency-Key`（16–80 碼英數或連字號）及符合 APP_PUBLIC_URL 的 Origin。
- `POST /api/orders/:id/payments`：為本人訂單建立付款嘗試；連點重用同一筆待付款嘗試。
- `GET /api/orders/:id`：本人查詢，不傳回金鑰、完整通知或其他會員資料。
- `POST /api/payments/ecpay/notify`：不要求會員 Cookie，接受 form-urlencoded，限制 32KB，拒絕重複欄位。使用完整參數驗簽，保存必要欄位，避免卡片額外資訊落庫。

流程：`pending_payment → payment_confirming → paid`。付款失敗須經查單確認後變成 `payment_failed`，才允許建立新的交易編號。
`RtnCode=10300066` 保持待確認。簽章、MerchantID、MerchantTradeNo、TradeNo 或金額不符不入帳。

通知交易內鎖定訂單、記錄指紋並安排補查，提交後才回 `1|OK`。失敗會回非成功狀態，讓綠界重送。
付款狀態由查單回應再次驗簽與核對後更新。無通知也會在付款嘗試建立約 10 分鐘後補查。
工作每 5 秒領取一筆，使用資料庫租約及 SKIP LOCKED；API 重啟後繼續未完成工作。查單失敗／未付款每 10 分鐘補查，403 至少等待 30 分鐘。
12 次仍未確認時工作改為 `review`，不誤判失敗，需人工核對。金流不會觸發出貨、權益、發票或其他正式動作。

`SimulatePaid=1` 只保存模擬通知，不更新訂單為已付款。這與在 stage 使用測試卡完成信用卡交易不同。
依官方說明，模擬通知測試可建立 ATM 取號訂單後從綠界測試後台操作；目前測試入口只提供信用卡，不含 ATM 取號功能。

## 5. 自動化與人工驗收

```powershell
npm.cmd run test:payments --workspace api
npm.cmd run check
npm.cmd run build
```

一般測試不連線綠界、不扣款，涵蓋公開簽章向量、篡改金額、會員權限、表單、失敗與模擬通知、連點及併發重送、落庫回滾、漏接補查與過期工作租約。
測試內的記憶體交易替身不代表 MySQL 鎖定已完成實測。

真實 MySQL 測試需先建立專用的空白資料庫 `overdrive_payment_test`（或同前綴加 `_小寫英數`），並提供具建表權限的測試連線資訊。
不能指向正式或業務資料庫。測試只清理自己建立的 UUID 資料，不刪資料庫：

```powershell
$env:MYSQL_PAYMENT_TEST_DATABASE='overdrive_payment_test'
node --env-file=.env.local --test apps/api/test/payments-mysql.test.js
```

未設定此變數時，該項整合測試會明確標示跳過。

人工測試請使用官方測試卡 `4311-9522-2222-2222`，未來有效年月、任意三碼安全碼及測試 3D 驗證碼 `1234`。

| 情境 | 預期 |
| --- | --- |
| 測試卡成功 | 有效通知及查單後 paid；返回頁只讀後端狀態 |
| 銀行拒付／簽章正確的失敗 fixture | 不入帳；保存代碼並補查確認 |
| 關閉付款頁／通知漏接 | 不直接判失敗；查單確認 |
| 同通知重送、多次並發 | 一筆通知指紋、同筆付款只更新一次 |
| 資料庫故障 | 不回成功確認；恢復後重送可處理 |
| 已提交但回應遺失 | 重送回 1\|OK，不重複更新 |
| 修改總額、編號或簽章 | 400，不改付款狀態 |
| 模擬付款 SimulatePaid=1 | 只記錄，不入帳 |
| API 重啟 | 工作仍在 MySQL，重啟後恢復 |

真正的綠界重送需在隔離測試環境暫時讓通知回應失敗，再恢復服務，等待官方約 5–15 分鐘重送；不要以修改一般使用者的訂單來模擬。
自動測試使用簽章 fixture 與查單替身，不能宣稱已完成綠界端到端交易。

## 官方規格來源

2026-12-09 從 `.ecpay-skill/references/Payment/全方位金流API技術文件.md` 核對下列同章官方頁面；索引的 `.md` 網址部分無法開啟，改用官網同章 HTML 頁面。

- [信用卡一次付清](https://developers.ecpay.com.tw/2866/)
- [付款通知](https://developers.ecpay.com.tw/2878/)
- [查詢訂單](https://developers.ecpay.com.tw/2890/)
- [檢查碼](https://developers.ecpay.com.tw/2902/)
- [介接注意事項](https://developers.ecpay.com.tw/2858/?hilite=2023)

遵循公開 HTTPS 通知、TLS、安全存放金鑰、主機時間校正及表單 POST；名稱及描述使用固定簡短商品文字，避免 HTML、控制字元與 WAF 系統指令關鍵字。
不要用 iframe 嵌入付款頁。正式環境尚未實作，不能只替換 MerchantID 就上線。
