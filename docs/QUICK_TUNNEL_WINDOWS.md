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

第一次使用時，空資料庫只匯入 `mysql/OVERDRIVE_V4.2_S13_全新資料庫初始化.sql`；既有資料庫依 [S13 資料庫架構與安全升級說明](DATABASE_ARCHITECTURE.md) 處理。

## 統一啟動入口

兩種模式都會在 API 尚未執行時，以隱藏輸入詢問 MySQL 密碼。密碼只傳給 API 子程序，不會寫入 `.env.local` 或提交到 Git。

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
npm run dev:cloudflare
```

等同於：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-cloudflare.ps1
```

腳本會啟動或確認本機 API、流程執行 API（3001）與 WebSocket，再啟動 Vite，最後只建立一條指向 Vite（5173）的 Quick Tunnel。同一個公開 hostname 由 Vite 轉送：

- `/backend` → 主 API `127.0.0.1:8787`
- 允許的 `/api/public/...` 路徑 → 流程執行 API `127.0.0.1:3001`
- `/collab` → WebSocket `localhost:1234`

等腳本輸出 `Cloudflare mode started.` 後，使用 `Frontend` 網址：

```text
https://<generated-name>.trycloudflare.com/workflows/demo
```

Cloudflare 模式會把相對路徑 `VITE_API_BASE_URL=/backend` 與 `VITE_COLLAB_WS_URL=/collab` 寫入根目錄及 `apps/web/.env.local`，不再寫入個別的隨機公開 URL。腳本要求 5173 埠在啟動前未被占用，確保 Vite 載入這些設定；它也會檢查 `http://127.0.0.1:3001/health`。若 Tunnel 建立失敗，腳本會關閉本次啟動的 Vite 與 `cloudflared`，避免阻擋稍後重試。

## 切換模式

切換前先停止上一個模式的流程執行 API、API、WebSocket、Vite 與 `cloudflared` 程序。Tunnel 會在背景執行，腳本會顯示 PID 與對應的 `Stop-Process -Id <PID>` 指令；也可用下列指令確認 Cloudflare 程序：

```powershell
Get-Process cloudflared -ErrorAction SilentlyContinue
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

1. 停止不再使用的 `cloudflared` 程序。
2. 使用 `Get-Process cloudflared` 確認沒有殘留程序。
3. 停止連續重試，等待限制解除後再執行腳本。

腳本會在啟動前檢查殘留的 `cloudflared` 程序，並且只申請一條 Tunnel，以降低短時間申請多條 Tunnel 而觸發限制的機率。Quick Tunnel 適合短時間測試。Docker 版的固定外網入口請參考 [ngrok 部署步驟](../README.md#3-申請-ngrok-網域與設定登入)。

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

### 顯示「等待首次同步」

確認 WebSocket 服務：

```powershell
Test-NetConnection localhost -Port 1234
Test-NetConnection 127.0.0.1 -Port 1234
```

本機模式的前端環境檔應包含：

```dotenv
VITE_COLLAB_WS_URL=ws://localhost:1234
VITE_API_BASE_URL=http://127.0.0.1:8787
```

Cloudflare 模式則應包含：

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

- `.env.local`
- `apps/web/.env.local`
- `.tmp/quick-tunnel/`（單一 Tunnel 的 stdout、stderr 與 PID）

以上檔案只供本機開發使用，不應提交到 Git。Cloudflare URL 會隨 Quick Tunnel 重建而改變，請以每次腳本輸出的新 URL 為準。
