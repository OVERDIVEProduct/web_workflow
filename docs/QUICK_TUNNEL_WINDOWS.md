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
