# OVERDRIVE

OVERDRIVE 是工作流程編輯器，支援節點與連線編輯、多人即時協作、流程執行、帳號註冊及驗證。本指南從一台新的 Windows 電腦開始，先啟動本機 Docker 版，再加上有 Google 登入限制的 ngrok 外網入口。

```text
本機瀏覽器 ──────────────→ Nginx
外網瀏覽器 → ngrok HTTPS → Nginx
                             ├─ 網頁與靜態檔案
                             ├─ 主 API → MySQL
                             ├─ 流程執行 API
                             └─ Yjs 協作 WebSocket → LevelDB
```

## 1. 安裝工具與 Clone 專案

1. 安裝 [Git for Windows](https://git-scm.com/downloads/win) 和 [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/)。Docker Desktop 使用 WSL 2 與 Linux 容器。若安裝程式要求啟用或更新 WSL，依安裝提示完成並重開機。
2. 開啟 Docker Desktop，等引擎啟動。開啟 PowerShell，確認以下指令能執行，最後一行應顯示 `linux`。

   ```powershell
   git --version
   docker compose version
   docker info --format '{{.OSType}}'
   ```

3. 在你要存放專案的資料夾執行以下指令。若 GitHub 要求驗證，請用有此儲存庫讀取權限的帳號。請使用含 `infra/compose.yaml` 和 `infra/start.ps1` 的分支或提交。

   ```powershell
   git clone https://github.com/OVERDIVEProduct/web_workflow.git
   Set-Location .\web_workflow
   ```

   若預設分支缺少部署檔，先用 `git branch -r` 查看遠端分支，再執行 `git switch '分支名稱'`，把引號內換成實際分支。

以下 PowerShell 指令均從專案根目錄執行。Node.js、npm、Nginx、MySQL Server 和 ngrok 代理程式都透過 Docker 安裝或執行。若想用圖形介面管理資料，可另安裝 [MySQL Workbench](https://dev.mysql.com/downloads/workbench/)。

## 2. 啟動 Docker 與初始化 MySQL

```powershell
powershell -ExecutionPolicy Bypass -File infra/start.ps1
docker compose -f infra/compose.yaml ps
Invoke-RestMethod 'http://127.0.0.1:8088/backend/healthz'
```

首次啟動會下載映像、建置前端和後端、在 `infra/secrets/` 產生兩份 MySQL 密碼檔，並建立 MySQL 和協作資料卷。MySQL 8.4 容器在空資料卷上只執行 `mysql/OVERDRIVE_V4.2_S13_全新資料庫初始化.sql`，建立 S09 相容的 35 張資料表（含 `schema_migrations`）；應用程式帳號 `overdrive_app` 由 Docker 初始化環境設定建立。既有資料庫／資料卷不會自動升級或清空，請先閱讀 [S09 安裝與升級說明](docs/DATABASE_ARCHITECTURE.md)。

等五個服務都顯示 `healthy`，且健康檢查顯示 `ok = True`、`database = up`，即可開啟 [本機登入頁面](http://127.0.0.1:8088/login)。

| 用途 | 預設位址 |
| --- | --- |
| 本機網站與 API 共同入口 | `http://127.0.0.1:8088` |
| Windows 上的 MySQL Workbench | `127.0.0.1:3307` |
| Docker 內主 API 存取 MySQL | `mysql:3306` |
| Docker 內 ngrok 存取 Nginx | `http://gateway:8081` |

### 確認資料庫內容

用 MySQL Workbench 新增 **Standard TCP/IP** 連線，Hostname 填 `127.0.0.1`、Port 填 `3307`、Username 填 `overdrive_app`、Default Schema 填 `overdrive`。密碼取自 `infra/secrets/mysql-app.txt`。也可直接從容器內使用 MySQL 客戶端：

```powershell
docker compose -f infra/compose.yaml exec mysql mysql -u overdrive_app -p overdrive
```

輸入同一個密碼，在 MySQL 提示符執行：

```sql
SHOW TABLES;
SELECT COUNT(*) AS workflows FROM workflows;
SELECT COUNT(*) AS members FROM members;
SELECT COUNT(*) AS accounts FROM user_accounts;
```

新安裝的業務資料表起初是空的，只有 `schema_migrations` 登記一筆結構版本。可從網頁的 `/register` 建立帳號，再走 `/login` 驗證。已有其他主機的資料庫或備份時，請依 [資料還原與 Windows MySQL 匯入說明](infra/README.md#備份和還原) 移轉資料。

### 開啟 Google 登入

1. 在 Google Cloud Console 建立 OAuth 用戶端 ID，應用程式類型選 **Web application**。設定 OAuth 同意畫面，並將測試帳號加入測試使用者。
2. 在 **Authorized JavaScript origins** 加入網站來源，例如 `http://localhost:8088`。在 **Authorized redirect URIs** 加入完整回呼網址，例如 `http://localhost:8088/backend/auth/google/callback`。外網使用 ngrok 時，改填固定 ngrok 網址下的 `/backend/auth/google/callback`。Google 會要求回呼網址與此處登記內容完全相同。
3. 將 `.env.example` 複製成專案根目錄的 `.env`，填入 Client ID、Client Secret、回呼網址及網站來源。外網設定請將 `GOOGLE_COOKIE_SECURE` 改成 `true`。

   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```

4. 重新建置並啟動 API 與網站：

   ```powershell
   docker compose --env-file .env -f infra/compose.yaml --profile ngrok up --build -d --wait
   ```

   API 啟動時會自動為既有 `user_accounts` 表新增 `google_sub` 唯一欄位、登入驗證資料表，並將 `password_hash` 改為可空值；不會刪除或重建既有資料。之後在 `/login` 或 `/register` 點 **Google**，同意授權後，系統會寄出 8 碼繁體中文登入驗證信，輸入正確驗證碼後才建立登入 session。已驗證的 Gmail 與 Google 名稱會新增或更新到 `user_accounts.email`、`user_accounts.display_name`。如果 Email 已有密碼帳號，Google 驗證成功後會連結到該帳號並保留原密碼。

   可在 Workbench 查看結果：

   ```sql
   SELECT id, email, display_name, google_sub, created_at
   FROM user_accounts
   ORDER BY created_at DESC;
   ```

Google OAuth Client Secret 僅放在本機 `.env`；此檔已排除於 Git。開發模式中的 Google 測試帳號需列入 OAuth 同意畫面的測試使用者名單。

### 本地 OAuth 測試

本地測試請開啟 `http://127.0.0.1:5173/login`，不要從 ngrok 網頁進入本地流程。`npm run dev:local` 會強制將 API 的 OAuth 回呼切換為 `http://127.0.0.1:8787/auth/google/callback`，不會沿用 `.env` 裡的 ngrok 回呼網址；因此需在 Google Cloud Console 另外加入這個 Authorized redirect URI。Google 規定回呼網址必須完全符合已授權 URI，但 localhost/loopback 位址可使用 HTTP。[Google OAuth 回呼規則](https://developers.google.com/identity/protocols/oauth2/web-server)

若 API 已經在 8787 埠執行，請先停止舊 API，再重新執行 `npm run dev:local`，讓新的本地 OAuth 環境變數生效。這個方式只能繞過 ngrok 的網域存取限制；若 Google OAuth 同意畫面仍在測試狀態，五位組員的 Gmail 仍需加入 Google Cloud Console 的 Test users。

Google 登入驗證信需要在 `.env` 填入 `SMTP_HOST`、`SMTP_PORT`、`SMTP_SECURE`、`SMTP_USER`、`SMTP_PASSWORD` 與 `SMTP_FROM`。`SMTP_SECURE=true` 用於直接 TLS（通常是 465），`false` 會使用 STARTTLS（通常是 587）；SMTP 未設定時，Google OAuth 會拒絕完成登入，不會假裝寄信成功。

登入後前往 **帳號資訊** 可更新暱稱、修改密碼及上傳頭像。頭像限制為 PNG、JPG 或 WebP，最多 2 MB，圖片存於 MySQL `user_accounts.avatar_data`。修改現有密碼需輸入目前密碼；Google 專用帳號可在此新增網站密碼。登入狀態使用 HttpOnly Cookie，30 天後到期；密碼更新後會撤銷此帳號其他登入工作階段。

## 3. 申請 ngrok 網域與設定登入

1. 在 [ngrok 控制台](https://dashboard.ngrok.com/) 註冊並登入。到 **Domains** 找到帳戶自動配發的 **dev domain**，例如 `your-assigned-name.ngrok-free.dev`。使用同一個帳戶和網域設定時，重開 ngrok 仍會使用同一網址。 [ngrok 網域說明](https://ngrok.com/docs/gateway/domains)
2. 在控制台打開 **Your Authtoken**，複製 token 值。執行下列腳本，將 token 貼入隱藏輸入欄，按 Enter。

   ```powershell
   powershell -ExecutionPolicy Bypass -File infra/set-ngrok-token.ps1
   ```

   腳本會將 token 存到 `infra/secrets/ngrok-authtoken.txt`，完成時顯示 `ngrok Authtoken saved locally.`。
3. 複製端點範本，使用記事本或你慣用的編輯器開啟副本。

   ```powershell
   Copy-Item -LiteralPath infra/ngrok-endpoint.example.yaml -Destination infra/secrets/ngrok-endpoint.yaml
   notepad .\infra\secrets\ngrok-endpoint.yaml
   ```

   - 將 `url` 改成第一步取得的完整 HTTPS 網址。
   - 將 `your-email@example.com` 換成允許登入的 Google 帳號 Email。若有多位使用者，沿用名單語法，例如 `['alice@example.com', 'bob@example.com']`，每一個 Email 外都加單引號。
   - 保留範本中的 `provider: google`、`deny` 規則與 `upstream.url: http://gateway:8081`。範本會保護整個外網入口，包含 API 和協作 WebSocket。 [ngrok 登入名單說明](https://ngrok.com/docs/gateway/traffic-policy/examples/add-authentication)

4. 儲存設定，啟動 ngrok，並查看容器日誌。

   ```powershell
   powershell -ExecutionPolicy Bypass -File infra/start.ps1 -Ngrok
   docker compose -f infra/compose.yaml --profile ngrok ps
   docker compose -f infra/compose.yaml --profile ngrok logs --tail 50 ngrok
   ```

`infra/secrets/` 和 `infra/backups/` 都排除於 Git 與 Docker 建置內容。個別部署可以用各自的 ngrok 帳戶和網域。若要沿用同一個網域把網站搬到新主機，先在原主機停止 ngrok，再從新主機啟動同一端點。

## 4. 從外網驗收

1. 用不同網路的電腦或手機開啟自己的 ngrok HTTPS 網址。免費網域首次造訪時可能顯示 **Visit Site**，確認是自己的網址後點選，再用名單內的 Google 帳號登入。未登入時，網站與 `/backend/healthz` 都會要求驗證。
2. 登入後開啟 `https://你的網域/backend/healthz`，確認回傳 `{"ok":true,"database":"up"}`，再開啟 `https://你的網域/workflows/demo`。
3. 要驗證流程執行，可新建一張白板，加入手動觸發節點與查看輸出節點，連接兩者並按 **Execute Workflow**。執行面板應顯示 `success`。外網使用受限的流程執行 API，HTTP Request 節點只支援指定 GET 來源。 [外網執行規則](apps/api/src/executionServer.js)
4. 要驗證協作，讓兩個視窗各自開啟同一個 `/workflows/<白板ID>`。在其中一個視窗修改便條紙，確認另一視窗收到更新。點一下畫布再按 `Ctrl+S`（Mac 為 `Cmd+S`），回到 Workbench 查詢 `workflows.graph_json`，確認修改已存入 MySQL。

ngrok 的 Google 登入是外網門禁。站內帳號註冊與驗證使用 Docker MySQL。即時協作使用 LevelDB 資料卷，白板清單、團隊清單與偏好設定則保存於各瀏覽器的 Local Storage。

## 5. 重開機、停止與備份

| 需求 | 從專案根目錄執行 |
| --- | --- |
| 開機後啟動本機與外網 | 開啟 Docker Desktop，等引擎就緒後執行 `powershell -ExecutionPolicy Bypass -File infra/start.ps1 -Ngrok` |
| 僅啟動本機環境 | `powershell -ExecutionPolicy Bypass -File infra/start.ps1` |
| 暫停外網 | `docker compose -f infra/compose.yaml --profile ngrok stop ngrok` |
| 停止所有服務並保留資料卷 | `docker compose -f infra/compose.yaml --profile ngrok down` |
| 備份 MySQL 與協作資料 | `powershell -ExecutionPolicy Bypass -File infra/backup.ps1` |

Docker Desktop 和 ngrok 容器保持運作時，外網網址可持續使用。備份指令會短暫暫停網站入口和協作服務，完成後會恢復，並將 SQL 與協作壓縮檔放到 `infra/backups/`。使用 `down --volumes` 會刪除 MySQL 與協作資料卷。 [資料管理、還原及故障檢查](infra/README.md)

## 6. 程式開發

要在 Windows 直接開發前端或執行檢查，可安裝 Node.js 24 與 npm，然後執行：

```powershell
npm ci
npm run check
npm run build
npm run test:engine
```

Vite 開發模式包含 `npm run dev:local` 與 `npm run dev:cloudflare`，另有獨立啟動 API、執行服務及協作服務的指令。這些模式的前置條件和埠號見 [Windows 開發與 Quick Tunnel 說明](docs/QUICK_TUNNEL_WINDOWS.md) 與 [API 文件](apps/api/README.md)。

## S13 資料庫管理

請依 [資料庫操作說明](docs/DATABASE_ARCHITECTURE.md) 使用 npm run db:check、db:setup 與唯一的 S13 初始化／升級入口。舊安裝途徑僅供歷史資料庫維護。
