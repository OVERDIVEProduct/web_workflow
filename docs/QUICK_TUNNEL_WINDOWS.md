# Windows 啟動與 Cloudflare 測試

> 若 Windows PowerShell 因執行原則封鎖 `npm.ps1`，可將下列指令的 `npm` 改為 `npm.cmd`，例如 `npm.cmd --version`。

本文件說明 Windows 上的本機模式與 Cloudflare Quick Tunnel 測試模式。兩者都是開發／驗收用途，不代表正式部署。

## 事前準備

請在專案根目錄確認：

```powershell
node -v
npm -v
cloudflared --version
```

先確認本機 MySQL 8.4 已啟動。以下使用預設埠 3306。若有自訂埠，請使用與根目錄 `.env` 一致的值。

```powershell
Test-NetConnection 127.0.0.1 -Port 3306
```

只有[全新空庫](DATABASE_MIGRATION_GUIDE.md#全新安裝)才匯入初始化 SQL。已有資料時，先執行 `npm run db:status:local`。若顯示待更新且確定是支援的個人開發庫，先停寫，再依[組員操作手冊](DATABASE_MIGRATION_GUIDE.md#檢查與更新個人開發庫)執行 `npm run db:update`、複查並重新啟動。版本未知或目標不符時請停止。

## 統一啟動入口

Cloudflare 模式會先比對專案 .env 的 MySQL 主機、埠、資料庫與帳號。相符時使用其中的密碼，否則依序使用 infra/secrets/mysql-app.txt 或隱藏輸入。請勿把密碼提交到 Git。

### 本機模式

```powershell
npm run dev:local
```

等同於：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-local.ps1
```

預設服務：

| 服務 | 位址 |
| --- | --- |
| MySQL | `127.0.0.1:3306` |
| API | `http://127.0.0.1:8787` |
| Workflow execution API | `http://127.0.0.1:3001` |
| 白板 WebSocket | `ws://127.0.0.1:5173/collab`，由 Vite 代理到主 API |
| Vite | `http://127.0.0.1:5173` |

### Cloudflare 模式

```powershell
npm run dev:cloudflare
```

等同於：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-cloudflare.ps1
```

腳本先唯讀檢查資料庫，通過後才替換上次的通道、啟動 Vite（5173）並取得一條 Quick Tunnel 網址。接著以該網址設定兩個 API 的 Origin 白名單並啟動服務。Vite 轉送以下路徑。

- `/backend` → 主 API `127.0.0.1:8787`
- 允許的 `/api/public/...` 路徑 → 流程執行 API `127.0.0.1:3001`
- `/collab` → 主 API WebSocket `127.0.0.1:8787`

等腳本輸出 `Cloudflare mode started.` 後，使用 `Frontend` 網址：

```text
https://<generated-name>.trycloudflare.com/
```

腳本透過子程序環境設定 /backend 和 /collab，不改寫 .env.local。確認本機 API、執行服務健康後，預設再等最多 90 秒檢查公開首頁及 /backend/healthz。DNS lookup failed 表示新網址尚未解析，請先等候，避免反覆申請網址。持續失敗可檢查本機 DNS、網路及 .tmp/quick-tunnel 的日誌。遇到 HTTP 429 請暫停重試。啟動失敗會清理本次服務。公開檢查不含登入後的白板同步。

## 切換模式

重新執行 `npm run dev:cloudflare` 會在檢查通過後關閉本專案上次記錄且 PID、名稱及啟動時間相符的程序，重新取得網址。若其他服務佔用 5173、8787、3001，請先確認用途。資料庫檢查失敗時既有通道仍保留，若要停寫，請從專案根目錄執行下列獨立停止指令。

```powershell
npm run stop:cloudflare
```

舊的相容入口仍可使用：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-quick-tunnel.ps1
```

它會轉呼叫 `start-cloudflare.ps1`。

## 流程執行 API 檢查

若不使用統一腳本，也可以手動啟動：

```powershell
npm run dev:execution
Invoke-WebRequest http://127.0.0.1:3001/health
```

回應應包含 `"ok":true`。`https://example.com` 不在目前 HTTP Request 節點的測試來源白名單中；本機可先使用 `https://jsonplaceholder.typicode.com/todos/1` 或 `https://httpbin.org/get`。

## Cloudflare 429

如果看到：

```text
quick tunnel provisioning failed with status 429
Tunnelstore request failed
```

這是 Cloudflare 暫時限制新 Quick Tunnel，不是 MySQL 或 API 錯誤。請：

停止連續重試，等待限制解除後再執行腳本。

腳本每次只申請一條 Tunnel，以降低短時間申請多條 Tunnel 而觸發限制的機率。Quick Tunnel 適合短時間測試。Docker 版的固定外網入口請參考 [ngrok 部署步驟](../infra/README.md#從外網連入)。

## 同步測試

### 同一台電腦

1. 執行 `npm run dev:local`。
2. 用 Chrome 與 Edge 開啟相同的：

   ```text
   http://127.0.0.1:5173/workflows/demo
   ```

3. 等待畫面顯示「已連線」及在線人數。
4. 測試新增、移動、修改、刪除節點與連線。
5. 確認另一個瀏覽器同步變更。

### 跨電腦

1. 主機執行 `npm run dev:cloudflare`。
2. 將腳本輸出的 `Frontend` URL 分享給測試者。
3. 所有人進入相同的 `/workflows/demo`。
4. 驗證節點、連線與在線人數同步。

## 啟動失敗排查

### 後端穩定模式與斷線紀錄

`npm run dev:cloudflare` 現在預設以穩定模式執行主 API 與執行服務，不使用 Node `--watch`。
Vite 仍保留前端熱更新；修改後端程式後，需手動重新執行完整啟動指令才會套用。
單獨的 `dev:api`、`dev:execution` 與 `dev:local` 仍維持原本的開發監看行為。
需要後端自動重啟時，可執行 `npm run dev:cloudflare -- -WatchBackend`；重啟會短暫切斷協作連線。
穩定模式不會自動恢復真正的程序崩潰，應先查閱結束紀錄，再排除原因並重新啟動。

啟動器為本次服務啟用有限的診斷記錄，離開時還原父程序的環境設定。
本機連線資訊與上傳診斷分開控制：`OVERDRIVE_CONNECTION_DIAGNOSTICS=1` 控制伺服器的有限連線記錄，
`VITE_CONNECTION_DIAGNOSTICS=1` 控制瀏覽器的 Metadata Console 訊息；兩者都不會開啟診斷上傳。
啟動器只自動開啟這兩項本機診斷，不再強制設定 `VITE_COLLAB_DIAGNOSTICS`。

完整診斷上傳維持明確選用。需要時，在同一個 PowerShell 設定前後端開關再啟動：

```powershell
$env:OVERDRIVE_DIAGNOSTICS = '1'
$env:VITE_COLLAB_DIAGNOSTICS = '1'
npm run dev:cloudflare
```

後端既有的 `logs/.enabled`（`npm run logs:enable`）也可啟用收集，但 `OVERDRIVE_DIAGNOSTICS=0` 會優先停用。
前端上傳只在 `VITE_COLLAB_DIAGNOSTICS=1` 時啟用；沒有明確設定就不會送出 `/diagnostics/client` 請求。
設定可來自程序環境或原有 dotenv，修改後須重啟 Vite／API，使用啟動器輸出的新網址並重新整理頁面。

白板與執行事件共用每頁最多 1 筆進行中請求、每分鐘 30 次嘗試及單筆 2 KiB 的限制，不保留待傳佇列。
逾時 5 秒取消；網路錯誤或 5xx 不重送舊事件，新事件退避 5～30 秒；429 依有效 Retry-After 冷卻，
缺少或無效時等待 60 秒。404／401／403 會停止本頁後續上傳，重新整理才重新判斷；
若仍手動開啟前端上傳、後端仍停用，每次重新整理仍可能出現第一筆 404。
上傳失敗不影響白板同步、儲存確認或執行事件的 REST 備援。

可執行 `npm run test:diagnostics:client` 驗證停用、停送、限流、逾時與欄位過濾，
以及 `npm run test:diagnostics:client:browser` 以隔離 Chrome 驗證本機 Console 與上傳開關分離、
連續三次重新整理時的零上傳或每頁首筆 404 後停送。不使用真實登入、使用者資料庫或公開 Tunnel。

執行 `npm run logs:connections` 可查看最近 200 筆已過濾的事件：

- 主 API／執行服務：程序啟動、PID、結束狀態、監看模式，以及來源檔內容或僅中繼資料變動。
- Vite：Metadata／白板／執行事件等路徑分類、握手狀態碼、連線存活時間、兩端 TCP 關閉及錯誤碼。
- 瀏覽器 Console：`[metadata]` 的建立、就緒、關閉代碼、重試及清理事件。

伺服器診斷每個服務最多保留兩個 128 KiB 檔案，限制每 5 秒 100 筆，超量僅記錄略過筆數。
不記錄 URL、查詢參數、白板／帳號 ID、Cookie、訊息內容、環境值或錯誤堆疊。
來源觀察器不會修改檔案或觸發服務重啟；穩定模式即使偵測到來源變動也只留下事件。
Node 監看模式的子程序自行重載時，runner PID 代表監看程序，不能當成內層服務 PID。
服務檔位於 `.tmp/quick-tunnel/{vite,main-api,execution}.connection.jsonl`，不應提交。

本機隔離驗證可執行 `npm run test:ws:idle`，預設持續 30 分鐘，使用兩個記憶體 API 替身，
比對無標頭與目前標頭處理的五類 WebSocket。若本機保留修改前快照，也會多跑一組舊版本。
此測試不會啟動 Cloudflare、連接使用者資料庫或停止現有服務；不能取代真實公開網址的驗收。
`npm run test:ws:metadata:browser` 另以真實 Chrome 驗證立即卸載與握手中清理，
確認清理後不會收到通知，也不因立即呼叫 CONNECTING 的 close 而產生警告。

啟動時先檢查 HTTPS 首頁和主 API，再以相同公開 Origin 連線至專用的 `/api/health/ws`。WSS 檢查必須完成握手並收到相符的 Pong 才會顯示啟動成功。每次上限 5 秒，暫時性錯誤最多嘗試 3 次，共用同一條 Tunnel。

檢查不傳送帳號 Cookie、不訂閱白板，也不會建立測試白板。腳本以系統亂數產生本次啟動專用的識別碼，僅透過程序環境傳給執行服務及探測工具，使用專用 request header 傳遞；不放入 URL、不寫入檔案或日誌、不修改既有金鑰，結束時還原原環境。

探測預設停用。啟用時仍要求正確 Origin 與識別碼，期限為本次公開 HTTPS 等待上限加 45 秒（最多 645 秒），最多允許 3 次握手、同時 1 條連線，每條最多 5 秒並受共用連線／控制訊框配額保護。不接受 subscribe 或其他應用訊息，不讀取白板、執行資料或資料庫。正式 run-events 保留握手前登入及權限檢查。登入後的 Yjs 同步及權限仍需另以兩個帳號驗證。

若畫面出現 `Stopping previous ...` 後回到提示字元，表示啟動檢查失敗而自動清理本次程序，不代表操作者關掉視窗。此時 5173 拒絕連線是清理後的結果。請先看最後的 `[HTTPS]`／`[WSS]` 錯誤，只有看到 `Cloudflare mode started.` 才代表啟動完成。

先前無登入探測使用正式 `/api/boards/cloudflare-probe/run-events`，與新增的握手前授權不相容，會得到 403 並清理服務。本次已拆成專用探測，沒有藉由放寬正式白板授權處理。

| 提示 | 處理方式 |
|---|---|
| 程序清理或啟動鎖 | 確認前一次啟動已結束，檢查程序紀錄。不要直接關閉所有 Node 程序。 |
| 連接埠已占用 | 依畫面提示查詢 OwningProcess，確認服務用途後再決定是否停止。 |
| HTTPS 或 WSS 429 | 暫停申請新網址，等待限流解除。 |
| WSS HTTP_403 | 核對本次 Origin、探測識別碼及有效期限；不是白板登入失敗，不能以放寬 ACL 解決。 |
| WSS HTTP_200 或 HTTP_404 | 確認 Vite 的 `/api/health/ws` 代理、執行服務版本及探測啟用設定。 |
| PROBE_TOKEN_MISSING | 使用完整啟動流程產生本次識別碼；不要把識別碼貼到對話、參數或檔案。 |
| HANDSHAKE_TIMEOUT 或 PONG_TIMEOUT | 前者未完成握手，後者已連線但未收到相符的心跳。檢查執行服務、網路及代理日誌。 |

本機回歸可執行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-cloudflare.ps1` 和 `node --test scripts/cloudflare-wss.test.mjs apps/api/test/startupSocketProbe.test.js apps/api/test/runEventsGateway.test.js`。不需要公開隧道或使用者資料庫；整合測試會穿過實際 Vite 設定及受保護執行 gateway，確認探測成功而正式未登入連線仍為 403。

### 顯示「等待首次同步」

本機和 Cloudflare 模式請先檢查下方的 8787 API 健康狀態及瀏覽器的 WebSocket 連線。只有另外啟動獨立 1234 服務時，才執行下列檢查。

```powershell
Test-NetConnection localhost -Port 1234
Test-NetConnection 127.0.0.1 -Port 1234
```

`dev:local` 和 `dev:cloudflare` 啟動 Vite 時都會傳入下列環境變數，不需手動改成 1234。

```dotenv
VITE_COLLAB_WS_URL=/collab
VITE_API_BASE_URL=/backend
```

修改環境檔後必須重啟 Vite。若服務已運作但仍未同步，開啟瀏覽器 DevTools 的 `Network → WS`，確認連線及 Yjs 初始同步。

### API 健康檢查

```powershell
Invoke-WebRequest http://127.0.0.1:8787/healthz -UseBasicParsing
```

應回傳包含 `"ok":true` 與 `"database":"up"` 的 JSON。

## 本機檔案

- 本機設定 `.env`、`.env.local` 與 `apps/web/.env.local`，以及 `dev:local` 建立的 `.tmp/dev/`
- Cloudflare 模式的 `.tmp/quick-tunnel/`（啟動鎖、程序清單、Vite 與 Tunnel 日誌及 PID）

以上檔案只供本機開發使用，不應提交到 Git。Cloudflare URL 會隨 Quick Tunnel 重建而改變，請以每次腳本輸出的新 URL 為準。
