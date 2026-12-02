# OVERDRIVE — Workflow Platform

OVERDRIVE 是以 React Flow 製作的視覺化工作流程編輯器。目前支援工作流程節點編輯、Yjs 多人同步、測試用 MySQL API，以及本機／Cloudflare 兩種啟動方式。

本文件以目前根目錄的 npm Workspaces 與啟動腳本為準。若使用其他分支，請以該分支的 `package.json` 和腳本內容為準。

## 目前功能

- React Flow 工作流程畫布：新增、拖曳、連線、刪除節點與便條紙註解。
- Yjs + `y-websocket` 多瀏覽器即時同步與在線人數。
- API：Workflow 儲存、測試會員資料、健康檢查。
- MySQL：Workflow 與測試會員資料使用 `overdrive` 資料庫。
- HTTP Request、Manual Trigger、Set、IF、Output 等節點的設定與測試功能。
- Workflow 執行引擎與測試套件。
- Windows 本機啟動腳本與 Cloudflare Quick Tunnel 測試腳本。

正式登入、Email 驗證、OAuth、正式權限控制，以及正式部署用的 Cloudflare named tunnel 尚未完成。

## 事前準備

需要安裝：

- Git
- Node.js 與 npm
- MySQL Server
- Windows PowerShell（Windows 使用腳本時）
- `cloudflared`（只有 Cloudflare 模式需要）

確認工具：

```powershell
node -v
npm -v
git --version
mysql --version
```

Windows Cloudflare 模式另外確認：

```powershell
cloudflared --version
```

## 安裝專案

在專案根目錄執行：

```powershell
npm ci
```

不要在此專案混用舊文件中的 pnpm 指令，也不要任意刪除或重建 `package-lock.json`。

## MySQL 初始化

先啟動 MySQL Server，再依序在 MySQL Workbench 或 mysql CLI 執行：

1. `mysql/建立資料庫.sql`
2. `mysql/建立API帳號及權限.sql`
3. `mysql/建立註冊帳號資料表.sql`（需要註冊功能時）

腳本預設使用以下連線設定：

```text
Host:     127.0.0.1
Port:     3306
Database: overdrive
User:     overdrive_app
```

啟動腳本會在 API 尚未運行時以隱藏輸入詢問 MySQL 密碼。密碼只會傳給 API 子程序，不會寫入 `.env.local` 或 Git。

確認 MySQL 正在監聽：

```powershell
Test-NetConnection 127.0.0.1 -Port 3306
```

## 啟動方式

所有啟動方式都必須從專案根目錄執行。

### 本機模式（建議先使用）

```powershell
npm run dev:local
```

等同於：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-local.ps1
```

腳本會自動啟動或確認：

| 服務 | 預設位址 |
| --- | --- |
| MySQL | `127.0.0.1:3306` |
| API | `http://127.0.0.1:8787` |
| Workflow execution API | `http://127.0.0.1:3001` |
| WebSocket | `ws://localhost:1234` |
| Vite | `http://127.0.0.1:5173` |

成功後開啟：

```text
http://127.0.0.1:5173/workflows/demo
```

### Cloudflare 模式

Cloudflare 模式需要先安裝並可執行 `cloudflared`：

```powershell
npm run dev:cloudflare
```

等同於：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-cloudflare.ps1
```

腳本會啟動本機 API、流程執行 API（3001）、WebSocket、Vite，並只建立一條指向 Vite 的 Quick Tunnel。同一個公開 hostname 由 Vite 將 `/backend` 代理到主 API（8787）、將允許的 `/api/public/...` 路徑代理到流程執行 API（3001），並將 `/collab` WebSocket 代理到協作服務（1234）。請以腳本最後輸出的 `Frontend` 網址開啟，例如：

```text
https://<generated-name>.trycloudflare.com/workflows/demo
```

Cloudflare 模式仍使用本機 MySQL；MySQL、API、流程執行 API 與 WebSocket 都不會各自建立公開 hostname。請保持流程執行 API、API、WebSocket、Vite 與單一 `cloudflared` 程序運作。腳本會輸出 Tunnel PID，停止時可使用對應的 `Stop-Process -Id <PID>`。

Quick Tunnel 是暫時測試用途，網址每次重啟可能改變，也沒有正式服務的穩定性或權限控制。長時間或正式使用應改用 Cloudflare named tunnel。

### 切換模式

切換本機／Cloudflare 模式前，先停止上一個模式的流程執行 API、API、WebSocket、Vite 與 `cloudflared` 程序，再執行另一個指令。Cloudflare 腳本若發現 Vite 已占用 5173 埠會中止，避免沿用尚未載入代理設定的舊程序。

舊的相容入口仍可使用，但建議使用上面的明確指令：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-quick-tunnel.ps1
```

它會轉呼叫 `start-cloudflare.ps1`。

## 同步測試

### 流程執行 API 檢查

兩種模式的啟動腳本都會自動啟動並檢查 3001 埠。若只想手動啟動執行服務，可在另一個終端機執行：

```powershell
npm run dev:execution
Invoke-WebRequest http://127.0.0.1:3001/health
```

回應應包含 `"ok":true`。測試 HTTP Request 節點時，請使用專案允許的測試來源，例如 `https://jsonplaceholder.typicode.com/todos/1` 或 `https://httpbin.org/get`；`https://example.com` 不在目前的測試來源白名單中。Cloudflare 公開執行路徑另有公開來源限制。

### 同一台電腦雙瀏覽器

1. 執行 `npm run dev:local`。
2. 在 Chrome 與 Edge（或兩個獨立瀏覽器視窗）開啟相同網址：

   ```text
   http://127.0.0.1:5173/workflows/demo
   ```

3. 點擊在線協作者圖示，等待狀態從「等待首次同步」變成「已連線」。
4. 在其中一個視窗新增、移動、修改或刪除節點與連線。
5. 確認另一個視窗出現相同變更。
6. 保持 WebSocket 程序運作，重新整理其中一個視窗，確認房間狀態可以重新同步。

兩個視窗必須使用相同的 workflow ID；`/workflows/demo` 與 `/workflows/test` 是不同房間。Yjs 房間名稱會使用 `overdrive-<workflowId>`。

### 跨電腦 Cloudflare 測試

1. 在主機執行 `npm run dev:cloudflare`。
2. 等待腳本輸出 `Cloudflare mode started.`。
3. 將腳本輸出的 `Frontend` 網址與 `/workflows/demo` 分享給測試者。
4. 所有瀏覽器使用相同的 workflow ID。
5. 測試新增、拖曳、修改、刪除節點與連線，以及在線人數。

### Cloudflare 429

如果看到以下訊息：

```text
quick tunnel provisioning failed with status 429
Tunnelstore request failed
```

這是 Quick Tunnel 暫時限制新隧道，不是 MySQL 或 API 錯誤。腳本目前只申請一條 Tunnel，已降低短時間建立多條 Tunnel 而觸發限制的機率；若仍遇到 429，請停止連續重試，等待限制解除後再執行。檢查程序：

```powershell
Get-Process cloudflared -ErrorAction SilentlyContinue
```

確定不需要這些程序後才停止它們：

```powershell
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process
```

## 測試與檢查

### 前端 TypeScript 檢查

```powershell
npm run check
```

### 前端正式建置

```powershell
npm run build
```

### Workflow Worker 測試

```powershell
npm run test:engine
```

### PowerShell 腳本語法檢查

```powershell
$files = 'scripts/start-local.ps1','scripts/start-cloudflare.ps1','scripts/start-quick-tunnel.ps1'
foreach ($file in $files) {
  $tokens = $null
  $errors = $null
  [System.Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) $file), [ref]$tokens, [ref]$errors) | Out-Null
  if ($errors.Count -gt 0) { throw "$file has PowerShell syntax errors." }
  Write-Host "$file : OK"
}
```

### API 健康檢查

```powershell
Invoke-WebRequest http://127.0.0.1:8787/healthz -UseBasicParsing
```

預期內容包含：

```json
{"ok":true,"database":"up"}
```

## 其他開發指令

| 指令 | 用途 |
| --- | --- |
| `npm run dev` | 只啟動 Vite 前端 |
| `npm run dev:api` | 只啟動 API |
| `npm run dev:collab` | 只啟動 WebSocket 協作服務 |
| `npm run dev:execution` | 啟動流程執行 API |
| `npm run test:engine` | 執行 Workflow Worker 測試 |

一般開發建議使用 `npm run dev:local`，避免漏啟動其中一個必要服務。

## 環境檔與敏感資料

啟動腳本可能產生：

- `.env.local`
- `apps/web/.env.local`
- `.tmp/quick-tunnel/`

這些檔案包含本機環境或暫時 Tunnel 資訊，不應提交到 Git。不要將 MySQL 密碼、Cloudflare token 或其他憑證寫入 README、`.env.example` 或提交內容。

## 重要文件

- `docs/QUICK_TUNNEL_WINDOWS.md`：Windows 啟動與 Quick Tunnel 詳細說明。
- `docs/COLLABORATION_V0.4.md`：Yjs 同步資料模型與限制。
- `docs/ROUTING.md`：頁面路由說明。
- `mysql/`：資料庫初始化與查詢 SQL。
- `scripts/start-local.ps1`：本機一鍵啟動腳本。
- `scripts/start-cloudflare.ps1`：Cloudflare 測試啟動腳本。
