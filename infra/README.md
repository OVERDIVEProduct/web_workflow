gir# Docker 部署與資料管理

登入／註冊 API 預設啟用帳號與來源 IP 頻率限制。Compose 僅信任私有 `gateway` DNS；8081 必須只供 ngrok／Cloudflare Tunnel 使用，不可公開映射。部署要求及驗收見 [API 安全設定](../apps/api/README.md#登入與註冊安全--authentication-security)。

瀏覽器安全標頭、防嵌入、CSP Report-Only、可信 HTTPS 轉址及短期 HSTS 的來源設定、產生／驗證、部署與回退步驟見 [瀏覽器安全標頭](../docs/browser-security-headers.md)。部署前須依實際入口確認 `infra/nginx/browser-security.settings.json` 的第一個公開 origin，產生設定並通過 `nginx -t`；不要把隔離測試當作線上驗收通過。

頭像完整解碼、Sharp 原生依賴及作業系統資源限制見 [頭像上傳安全](../docs/avatar-security.md)。更新後須重建 backend 映像，保留 `/usr/bin/prlimit`；此限制不修改資料庫結構或既有頭像。

OVERDRIVE 使用獨立的 `overdrive` Compose 專案。Docker 版的網站與 MySQL 僅綁定本機，分別使用 `8088` 和 `3307`。Windows 開發模式可使用 `5173`，但應指向已確認為 S14 的隔離資料庫；不得把正式舊庫當成測試庫。

以下 PowerShell 指令都從專案根目錄執行。

`infra/start.ps1` 預設合併 `compose.local.yaml`，僅供 loopback HTTP 開發；`-Ngrok` 使用正式 HTTPS 設定，不合併該覆寫檔。單獨 `compose.yaml` 及固定網域部署強制 Secure Cookie。模式、必要公開網址及驗收見 [Cookie 安全設定](../docs/cookie-security.md)。

## 啟動與維護

```powershell
powershell -ExecutionPolicy Bypass -File infra/start.ps1
docker compose -f infra/compose.yaml ps
docker compose -f infra/compose.yaml logs --tail 100 gateway api execution collaboration mysql
```

首次啟動會建立本機密碼檔和兩個資料卷。全新 MySQL 資料卷只執行 [S14 初始化 SQL](../mysql/S14_全新資料庫初始化.sql)，直接建立修訂 016 的 33 張表。既有資料卷不會自動升級。

**已有容器資料時**，先按[備份和還原](#備份和還原)保存資料並核對 [S14 架構](../docs/DATABASE_ARCHITECTURE.md)。若版本不符，交由維護者在另一個環境演練。不要刪除資料卷或重匯初始化檔。

主機 3307 映射到容器 3306 時，只可在確認是本人開發庫且連線設定指向該映射埠後，用 `npm run db:status:local` 唯讀檢查。`db:update` 會拒絕這種映射。`db:seed:local` 固定使用主機的 3306，可能連到另一個實例，勿用於此容器。

密碼檔和備份目錄已排除於 Git 與 Docker 建置內容。正常停止可使用 `docker compose -f infra/compose.yaml --profile ngrok down`。加上 `--volumes` 會刪除兩個資料卷。

| 網站路徑                                          | 服務                                                |
| ------------------------------------------------- | --------------------------------------------------- |
| 一般頁面與靜態檔案                                | Nginx 供應建置後的網站                              |
| `/backend/…`                                      | 主 API，例如 `/backend/healthz` 會檢查 MySQL        |
| `/api/boards/<ID>/runs`、`/api/boards/<ID>/steps` | Execution API，仍需正式會員與白板 ACL               |
| `/api/public/…`                                   | 僅保留明確允許的公開測試路徑；舊公開執行入口已退場  |
| `/collab/…`                                       | Main API 驗證會員與 ACL 後提供的正式 Yjs WebSocket  |
| `/demo-collab/…`                                  | Main API 驗證限期房間憑證後提供的範例 Yjs WebSocket |

想調整分流時，編輯 `infra/nginx/default.conf`，再執行以下指令。

```powershell
docker compose -f infra/compose.yaml exec gateway nginx -t
docker compose -f infra/compose.yaml exec gateway nginx -s reload
```

## 不存在頁面的 HTTP 404 / HTTP 404 for unknown pages

有效頁面維持 HTTP 200；未知頁面以 HTTP 404 回傳同一份應用程式入口，顯示原有 404 畫面並保留網址。Vite 開發／預覽及 Nginx 都適用。靜態資源缺失與 API 回應維持各自的狀態及內容，不套用頁面的 HTML。站內 React Router 導覽沒有新的文件請求，因此不會產生新的文件 HTTP 狀態；直接開啟或重新整理時才會收到文件的 404。

Valid pages return HTTP 200. Unknown pages return the application shell with HTTP 404, preserving the URL and the existing error page. This applies to Vite development, preview and Nginx. Missing assets and API responses retain their own status and body. React Router navigation does not make a new document request; the document's 404 is returned on direct navigation or reload.

新增路由時，在 `apps/web/src/app/routes.ts` 定義路徑，並在 `App.tsx` 引用。接著產生 Nginx 清單並執行驗證：

When adding a route, define its path in `apps/web/src/app/routes.ts` and reference it in `App.tsx`. Then regenerate and verify the Nginx route list:

```powershell
npm run routes:generate
npm run routes:check
npm run test:page-status
```

開發服務須重新啟動以載入 Vite 設定；既有 Docker 部署須重建 gateway 映像並重新建立 gateway 容器，再檢查 Nginx 設定。部署後請以實際網址驗證未知頁面為 404、有效頁面為 200。隔離測試不等同線上驗收。

Restart the development server to load the Vite configuration. For an existing Docker deployment, rebuild the gateway image, recreate the gateway container and check the Nginx configuration. Verify 404 for an unknown page and 200 for a valid page at the deployed URL. Isolated tests do not verify the live deployment.

## 從外網連入

首次註冊 ngrok、取得開發網域、儲存 Authtoken 及填寫 Google 登入名單，請依 `infra/ngrok-endpoint.example.yaml` 與 `infra/set-ngrok-token.ps1`；模式區分見 [根目錄 README](../README.md#4-本機服務對外連線)。

- 已設定的主機可用 `powershell -ExecutionPolicy Bypass -File infra/start.ps1 -Ngrok` 啟動本機與外網服務。
- 修改 `infra/secrets/ngrok-endpoint.yaml` 的登入名單後，以 `docker compose -f infra/compose.yaml --profile ngrok up -d --force-recreate ngrok` 套用。
- 暫停外網入口可執行 `docker compose -f infra/compose.yaml --profile ngrok stop ngrok`。

## 故障檢查

```powershell
docker compose -f infra/compose.yaml --profile ngrok ps
docker compose -f infra/compose.yaml --profile ngrok logs --tail 100 mysql api gateway collaboration execution ngrok
Invoke-RestMethod 'http://127.0.0.1:8088/backend/healthz'
```

若本機端口已被占用，可在啟動腳本所在的 PowerShell 設定 `$env:OVERDRIVE_WEB_PORT = '8089'` 或 `$env:OVERDRIVE_MYSQL_PORT = '3308'`，再用對應新埠開啟本機網站或 Workbench。ngrok 透過 Docker 內的 `gateway:8081` 連線。

若啟動腳本要求還原 MySQL 憑證，請把原本的 `mysql-app.txt` 和 `mysql-root.txt` 放回 `infra/secrets/`，讓容器能連上該資料卷。若 ngrok 登入後顯示 `403`，請確認所選 Google Email 與設定檔中的名單完全相同。

## 查看資料

在 MySQL Workbench 新增 **Standard TCP/IP** 連線。

| 設定           | 值                                                                  |
| -------------- | ------------------------------------------------------------------- |
| Hostname       | `127.0.0.1`                                                         |
| Port           | `3307`                                                              |
| Username       | `overdrive_app`                                                     |
| Default Schema | `overdrive`                                                         |
| Password       | 查看 `infra/secrets/mysql-app.txt`，也可存到 Workbench 的密碼保管庫 |

`infra/secrets/mysql-root.txt` 供容器內備份或還原使用。可在容器內執行 `docker compose -f infra/compose.yaml exec mysql mysql -u root -p overdrive` 來進行管理。

| 資料                                                   | 位置與查看方式                                                                                                                                                               |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工作流程、會員、團隊、專案、正式白板權限與登入工作階段 | MySQL 資料卷 `overdrive_mysql-data`。在 Workbench 查看 `workflows`、`user_accounts`、`boards`、`account_sessions`，或參閱 [S14 資料庫架構](../docs/DATABASE_ARCHITECTURE.md) |
| 已儲存的節點和連線                                     | MySQL `workflows.graph_json`，可用 `SELECT JSON_PRETTY(graph_json) FROM workflows WHERE id = '填入工作流程 ID';` 閱讀或匯出                                                  |
| 正式即時協作文件                                       | Main API 的 MySQL `board_yjs_snapshots`／`board_yjs_updates`；獨立 Collaboration 服務的 LevelDB 資料卷仍會備份，但不是正式 `/collab` 的權限來源                              |
| 流程執行結果                                           | 執行 API 記憶體。可在編輯器查看當次結果，服務重啟後會清除                                                                                                                    |
| 範例白板備份與偏好設定                                 | 範例畫布備份用 IndexedDB；部分偏好設定用 Local Storage。每個網站來源各有自己的瀏覽器資料，`5173` 和 `8088` 不共用                                                            |
| 服務日誌                                               | `docker compose logs`，按服務查看，每個容器輪替保留最多三個日誌檔                                                                                                            |

帳號清單可用 `SELECT id, email, display_name, google_sub, avatar_mime_type, created_at FROM user_accounts ORDER BY created_at DESC;` 查看。頭像二進位內容存在 `avatar_data`；登入工作階段只存不可直接用來登入的雜湊 token。

正式白板編輯經 Main API 的 WebSocket 同步，保存狀態顯示 MySQL 是否已確認；可按 `Ctrl+S`（Mac 為 `Cmd+S`）要求保存。範例房間只在伺服器記憶體暫存，並由各瀏覽器的 IndexedDB 留存本機備份。

## 備份和還原

以下僅適用於本專案的 Docker Compose。原生 Windows 個人開發庫請看[組員備份與復原步驟](../docs/DATABASE_MIGRATION_GUIDE.md#備份與失敗復原)。下列指令會短暫停止 Docker 版網頁入口與協作服務，產生 MySQL 的文字 SQL 和協作資料的壓縮檔，然後恢復服務。

```powershell
powershell -ExecutionPolicy Bypass -File infra/backup.ps1
```

完成後會列出 `infra/backups/<UTC 時間>/` 路徑，內含 `overdrive.sql` 和 `collaboration.tar.gz`。帶有 `.partial` 的目錄是中斷的備份。備份可能含帳號及工作流程資料，可透過檔案總管複製到你的備份位置。

### 先還原到獨立環境

**S14 注意：** 以下 Compose 復原流程只適用已核對結構及備份內容的獨立同版環境。S13 或更舊的完整備份不得直接覆寫到 S14 已初始化的資料庫；目前不提供舊庫自動升級。

用新的 Compose 專案名稱和連接埠，便可先檢查備份內容。以下範例假設原 Compose 已建置，並使用一個新的 `overdrive-recovery` 專案。每次演練請使用尚未有資料卷的專案名稱，讓協作壓縮檔能解開到空資料卷。

```powershell
$env:OVERDRIVE_WEB_PORT = '8089'
$env:OVERDRIVE_MYSQL_PORT = '3308'
docker compose -p overdrive-recovery -f infra/compose.yaml up --wait mysql
docker compose -p overdrive-recovery -f infra/compose.yaml exec mysql mysql --default-character-set=utf8mb4 -u root -p overdrive
```

輸入 `infra/secrets/mysql-root.txt` 的密碼後，在 MySQL 提示符執行 `SOURCE /backups/<UTC 時間>/overdrive.sql`，驗證資料後輸入 `exit`。再把協作壓縮檔解開到復原專案的新資料卷。請將範例的時間目錄換成實際備份目錄。

```powershell
docker compose -p overdrive-recovery -f infra/compose.yaml run --build --rm --no-deps --entrypoint tar collaboration -xzf '/backups/<UTC 時間>/collaboration.tar.gz' -C /data/collaboration
docker compose -p overdrive-recovery -f infra/compose.yaml -f infra/compose.local.yaml up --build --wait
```

開啟 `http://127.0.0.1:8089` 檢查網站及資料。完成後，可停止復原環境並清掉本次 PowerShell 設定。

```powershell
docker compose -p overdrive-recovery -f infra/compose.yaml down
Remove-Item Env:OVERDRIVE_WEB_PORT, Env:OVERDRIVE_MYSQL_PORT
```

### 舊 Windows MySQL 資料

先以 Workbench **Data Export** 備份完整舊 `overdrive` schema。此處指容器內的全新 S14 資料庫，容器舊庫不支援本機工具自動遷移；不要直接匯入或覆寫 S14 已初始化的資料庫。
