# OVERDRIVE

OVERDRIVE 是 React 工作流程編輯器，提供正式會員白板、團隊與專案、MySQL 保存、工作流程執行，以及 WebSocket／Yjs 協作。公開 `/demo` 使用限期記憶體房間與瀏覽器 IndexedDB 備份，不使用正式會員白板資料表。

## 專案結構

| 目錄 | 用途 |
| --- | --- |
| `apps/web` | React／Vite 網站與白板編輯器 |
| `apps/api` | Main API、正式協作入口、範例房間及 Execution API |
| `apps/collaboration` | 保留的獨立 y-websocket 服務；正式 `/collab` 由 Main API 驗證權限 |
| `apps/worker`、`packages/shared` | 工作流程引擎與共用型別／規則 |
| `mysql`、`scripts/database` | S14 SQL、Schema Contract、歷史 Migration 與資料庫指令 |
| `infra` | Docker Compose、Nginx、備份及外網入口 |

## S14 全新資料庫

全新安裝使用 MySQL 8.4 與 [`S14 初始化 SQL`](mysql/S14_全新資料庫初始化.sql)，結構為 **29 張表、211 個欄位、45 個外鍵約束**。七張舊匿名／訪客表已退場；既有舊庫不會自動升級，也不可直接套用全新初始化檔。欄位型別、可空值、預設值與索引以 [`s14-contract.json`](mysql/internal/schema/s14-contract.json) 為準；資料表關係與用途見[資料庫架構](docs/DATABASE_ARCHITECTURE.md)。

S04～S13 的執行期契約與升級工具已退出現行專案。已發布 Migration 的 SQL 原文與校驗清單仍保留於 `mysql/migrations/`、`mysql/internal/migrations.json`，供版本追溯；不作為 S14 新庫安裝命令。

```powershell
npm run db:check
npm run check
npm run build
```

資料庫帳號請依最小權限建立：應用程式帳號只存取 `overdrive`，管理員帳號只用於初始化、備份及還原。Docker `infra/start.ps1` 會在 `infra/secrets/` 建立獨立的應用程式與 root 密碼檔，兩者不進 Git。不要把正式密碼放入 `.env.example`、`VITE_` 變數或瀏覽器程式碼。備份與隔離還原方式見 [`infra/README.md`](infra/README.md#備份和還原)。

## 1. Windows 本機開發

安裝 Node.js、npm、MySQL 8.4，並先準備**隔離且已初始化的 S14 資料庫**。複製 `.env.example` 為本機 `.env`，填入自己的 MySQL 連線及需要的 OAuth／SMTP 設定。`scripts/start-local.ps1` 會檢查連線並啟動 Web、Main API、Execution API；獨立 Collaboration 可另啟動。腳本會使用本機 `.env` 或互動讀取資料庫密碼，不需更動正式資料庫。

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File scripts/start-local.ps1 -WebPort 5173 -ApiPort 8787 -ExecutionPort 3001 -MySqlPort 3307
# 如需獨立 Collaboration 服務，在另一個 PowerShell 視窗執行：
npm run dev:collab
```

網站預設 `http://127.0.0.1:5173`；Main API 為 `8787`、Execution API 為 `3001`。Vite 透過 `/backend`、`/collab`、`/demo-collab`、`/api` 代理；改埠時需同步設定 `OVERDRIVE_MAIN_API_PROXY_TARGET` 與 `OVERDRIVE_EXECUTION_API_PROXY_TARGET`。本機 PowerShell 視窗中按 `Ctrl+C` 關閉各服務。完整參數見腳本的 `param` 區塊。

## 2. 正式版本建置

```powershell
npm ci
npm run check
npm run build
```

產物位於 `apps/web/dist`。Build 不會部署網站，也不會初始化或修改正式資料庫。後端需要 Main API、Execution API 與 MySQL；正式協作 WS 由 Main API 的 `/collab` 提供，範例 WS 由 `/demo-collab` 提供。

## 3. Docker 本機部署

先啟動 Docker Desktop 的 Linux 容器引擎，在**全新 Compose 資料卷**上執行：

```powershell
powershell -ExecutionPolicy Bypass -File infra/start.ps1
docker compose -f infra/compose.yaml ps
Invoke-RestMethod 'http://127.0.0.1:8088/backend/healthz'
```

網站入口為 `http://127.0.0.1:8088`、MySQL Workbench 預設連 `127.0.0.1:3307`。Compose 啟動 gateway、Main API、Execution API、獨立 Collaboration、MySQL；gateway 將正式與範例協作 WS 都代理至 Main API。全新 MySQL 資料卷只載入 S14 SQL；已有資料卷須先核對結構及備份，不要刪卷來繞過版本錯誤。

```powershell
docker compose -f infra/compose.yaml --profile ngrok down
```

`down` 保留資料卷；請勿加入 `--volumes`，除非明確要銷毀該隔離環境。更多健康檢查、服務日誌、備份與還原指令見 [`infra/README.md`](infra/README.md)。

## 4. 本機服務對外連線

- **ngrok**：將 `infra/ngrok-endpoint.example.yaml` 複製至 `infra/secrets/ngrok-endpoint.yaml`，設定自己的固定 HTTPS 網域與 Google 登入名單，再執行 `infra/set-ngrok-token.ps1`，最後用 `infra/start.ps1 -Ngrok` 啟動。詳見 [`infra/README.md`](infra/README.md#從外網連入)。
- **Cloudflare Tunnel**：使用既有 `scripts/start-cloudflare.ps1`（或 `scripts/start-quick-tunnel.ps1`）與其參數。此模式由本機 Web／API／Execution 程序提供服務；外網 Origin、OAuth 回呼與 Cookie 安全設定需與實際 HTTPS 網域一致。不要把 tunnel 憑證或 API Key 寫入 Git。

- **Cloudflare Named Tunnel（新增）**：固定網址 `overdrive.dpdns.org` 使用獨立 `infra/compose.named-tunnel.yaml`，沿用本機 MySQL `3306`。先用 `npm run tunnel:setup` 設定憑證，`npm run dev:named` 驗證網站，再用 `npm run tunnel:connect` 接上固定網址；見 [Named Tunnel 操作](docs/NAMED_TUNNEL_WINDOWS.md)。既有 Local、ngrok、Quick Tunnel 保留。

所有外網方式都不會代替網站內的會員、白板 ACL 與 Execution API 權限檢查。未設定 SMTP 時，Google 登入的驗證信無法完成；未設定 ECPay stage 憑證時，不應宣稱金流端到端通過。

## 驗收狀態

S14/S15 程式及自動化測試結果、隔離 MySQL 證據與尚待手動操作的項目，分別記錄在 [`S14_IMPLEMENTATION_REVIEW.md`](docs/S14_IMPLEMENTATION_REVIEW.md) 和 [`S15_RELEASE_REVIEW.md`](docs/S15_RELEASE_REVIEW.md)。
