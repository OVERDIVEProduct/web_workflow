# Windows 啟動與 Cloudflare 測試

本文件說明 Windows 上的本機模式與 Cloudflare Quick Tunnel 測試模式。兩者都是開發／驗收用途，不代表正式部署。

## 事前準備

請在專案根目錄確認：

```powershell
node -v
npm -v
cloudflared --version
```

MySQL Server 必須已啟動並監聽 `127.0.0.1:3306`：

```powershell
Test-NetConnection 127.0.0.1 -Port 3306
```

第一次使用時，隔離的全新空資料庫使用 `mysql/S14_全新資料庫初始化.sql`。S14 不提供既有舊庫的自動升級入口；舊庫須先獨立審查，不可直接匯入初始化 SQL。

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
| WebSocket | `ws://localhost:1234` |
| Vite | `http://127.0.0.1:5173` |

### Cloudflare 模式

```powershell
npm.cmd run dev:cloudflare
```

等同於：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-cloudflare.ps1
```

腳本先啟動 Vite（5173），取得一條 Quick Tunnel 的網址，再用該網址設定兩個 API 的 Origin 白名單並啟動服務。Vite 轉送以下路徑。

- `/backend` → 主 API `127.0.0.1:8787`
- 允許的 `/api/public/...` 路徑 → 流程執行 API `127.0.0.1:3001`
- `/collab` → 主 API WebSocket `127.0.0.1:8787`

等腳本輸出 `Cloudflare mode started.` 後，使用 `Frontend` 網址：

```text
https://<generated-name>.trycloudflare.com/
```

腳本透過子程序環境設定 /backend 和 /collab，不改寫 .env.local。確認本機 API、執行服務健康後，預設再等最多 90 秒檢查公開首頁及 /backend/healthz。DNS lookup failed 表示新網址尚未解析，請先等候，避免反覆申請網址。持續失敗可檢查本機 DNS、網路及 .tmp/quick-tunnel 的日誌。遇到 HTTP 429 請暫停重試。啟動失敗會清理本次服務。公開檢查不含登入後的白板同步。

## 切換模式

重新執行 npm.cmd run dev:cloudflare 會先關閉本專案上次記錄且 PID、名稱及啟動時間相符的程序，重新取得網址。若其他服務佔用 5173、8787、3001，請先自行確認用途。只要關閉本次服務，請從專案根目錄執行下列指令。

```powershell
npm.cmd run stop:cloudflare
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

腳本每次只申請一條 Tunnel，以降低短時間申請多條 Tunnel 而觸發限制的機率。Quick Tunnel 適合短時間測試。Docker 版的固定外網入口請參考 [ngrok 部署步驟](../README.md#3-申請-ngrok-網域與設定登入)。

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

1. 主機執行 `npm.cmd run dev:cloudflare`。
2. 將腳本輸出的 `Frontend` URL 分享給測試者。
3. 所有人進入相同的 `/workflows/demo`。
4. 驗證節點、連線與在線人數同步。

## 啟動失敗排查

啟動時先檢查 HTTPS 首頁和主 API，再以相同公開 Origin 連線至 `/api/boards/cloudflare-probe/run-events`。WSS 檢查必須完成握手並收到相符的 Pong 才會顯示啟動成功。每次上限 5 秒，暫時性錯誤最多嘗試 3 次，共用同一條 Tunnel。

檢查不傳送帳號 Cookie、不訂閱白板，也不會建立測試白板。登入後的 Yjs 同步及權限需另以兩個帳號驗證。

| 提示 | 處理方式 |
|---|---|
| 程序清理或啟動鎖 | 確認前一次啟動已結束，檢查程序紀錄。不要直接關閉所有 Node 程序。 |
| 連接埠已占用 | 依畫面提示查詢 OwningProcess，確認服務用途後再決定是否停止。 |
| HTTPS 或 WSS 429 | 暫停申請新網址，等待限流解除。 |
| WSS HTTP_403 | 核對執行服務的 Origin 白名單是否包含本次完整網址。 |
| WSS HTTP_200 或 HTTP_404 | 檢查 Vite 的 run-events 代理及 WebSocket Upgrade 是否正確轉送。 |
| HANDSHAKE_TIMEOUT 或 PONG_TIMEOUT | 前者未完成握手，後者已連線但未收到相符的心跳。檢查執行服務、網路及代理日誌。 |

本機回歸可執行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-cloudflare.ps1` 和 `node --test scripts/cloudflare-wss.test.mjs`。兩者都不需要公開隧道。

### 顯示「等待首次同步」

Cloudflare 模式請先檢查下方的 8787 API 健康狀態及瀏覽器的 WSS 連線。只有使用獨立 1234 WebSocket 服務時，才執行下列檢查。

```powershell
Test-NetConnection localhost -Port 1234
Test-NetConnection 127.0.0.1 -Port 1234
```

本機模式的前端環境檔應包含：

```dotenv
VITE_COLLAB_WS_URL=ws://localhost:1234
VITE_API_BASE_URL=http://127.0.0.1:8787
```

Cloudflare 模式由腳本直接設定下列環境變數，無須編輯檔案。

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

## 產生的檔案

- 本機模式使用的 `.env.local` 與 `apps/web/.env.local`
- Cloudflare 模式的 `.tmp/quick-tunnel/`（啟動鎖、程序清單、Vite 與 Tunnel 日誌及 PID）

以上檔案只供本機開發使用，不應提交到 Git。Cloudflare URL 會隨 Quick Tunnel 重建而改變，請以每次腳本輸出的新 URL 為準。
