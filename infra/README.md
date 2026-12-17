# Docker 部署與資料管理

OVERDRIVE 使用獨立的 `overdrive` Compose 專案。Docker 版的網站與 MySQL 僅綁定本機，分別使用 `8088` 和 `3307`。原 Windows 開發模式可繼續使用 `5173`、`3306` 和現有資料庫。

以下 PowerShell 指令都從專案根目錄執行。

## 啟動與維護

```powershell
powershell -ExecutionPolicy Bypass -File infra/start.ps1
docker compose -f infra/compose.yaml ps
docker compose -f infra/compose.yaml logs --tail 100 gateway api execution collaboration mysql
```

首次啟動會建立本機密碼檔和兩個資料卷，並在空 MySQL 資料卷只執行 `mysql/OVERDRIVE_V4.2_S13_全新資料庫初始化.sql`。S09 既有資料卷必須先備份及依 [安全升級說明](../docs/DATABASE_ARCHITECTURE.md) 登記相容 Schema 版本；不可刪除資料卷來解決版本錯誤。密碼檔和備份目錄已排除於 Git 與 Docker 建置內容。正常停止可使用 `docker compose -f infra/compose.yaml --profile ngrok down`。加上 `--volumes` 會刪除兩個資料卷。

| 網站路徑 | 服務 |
| --- | --- |
| 一般頁面與靜態檔案 | Nginx 供應建置後的網站 |
| `/backend/…` | 主 API，例如 `/backend/healthz` 會檢查 MySQL |
| `/api/runs`、`/api/steps` | 本機流程執行 API。原本的本機請求檢查繼續生效 |
| 允許的 `/api/public/…` | 流程執行 API 的公開測試路徑規則 |
| `/collab/…` | Yjs 協作 WebSocket |

想調整分流時，編輯 `infra/nginx/default.conf`，再執行以下指令。

```powershell
docker compose -f infra/compose.yaml exec gateway nginx -t
docker compose -f infra/compose.yaml exec gateway nginx -s reload
```

## 從外網連入

首次註冊 ngrok、取得開發網域、儲存 Authtoken 及填寫 Google 登入名單的完整步驟見 [根目錄 README](../README.md#3-申請-ngrok-網域與設定登入)。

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

| 設定 | 值 |
| --- | --- |
| Hostname | `127.0.0.1` |
| Port | `3307` |
| Username | `overdrive_app` |
| Default Schema | `overdrive` |
| Password | 查看 `infra/secrets/mysql-app.txt`，也可存到 Workbench 的密碼保管庫 |

`infra/secrets/mysql-root.txt` 供容器內備份或還原使用。可在容器內執行 `docker compose -f infra/compose.yaml exec mysql mysql -u root -p overdrive` 來進行管理。

| 資料 | 位置與查看方式 |
| --- | --- |
| 工作流程、測試會員、註冊帳號與登入工作階段 | MySQL 資料卷 `overdrive_mysql-data`。在 Workbench 查看 `workflows`、`members`、`user_accounts`、`account_sessions`，或執行 [資料查詢 SQL](../mysql/查詢目前資料庫內容.sql) |
| 已儲存的節點和連線 | MySQL `workflows.graph_json`，可用 `SELECT JSON_PRETTY(graph_json) FROM workflows WHERE id = '填入工作流程 ID';` 閱讀或匯出 |
| 即時協作文件 | LevelDB 資料卷 `overdrive_collaboration-data`。用下方備份指令封存，已儲存的工作流程可透過 MySQL 檢視 |
| 流程執行結果 | 執行 API 記憶體。可在編輯器查看當次結果，服務重啟後會清除 |
| 白板清單、瀏覽器備份與偏好設定 | 原瀏覽器的 Local Storage。在瀏覽器開發工具的 Application → Local Storage 選擇原網站位址。每個來源各有自己的資料，`5173` 和 `8088` 會看到不同的瀏覽器資料 |
| 服務日誌 | `docker compose logs`，按服務查看，每個容器輪替保留最多三個日誌檔 |

帳號清單可用 `SELECT id, email, display_name, google_sub, avatar_mime_type, created_at FROM user_accounts ORDER BY created_at DESC;` 查看。頭像二進位內容存在 `avatar_data`；登入工作階段只存不可直接用來登入的雜湊 token。

白板編輯會即時同步到協作服務。要把當前畫布存入 MySQL，先點一下畫布，再按 `Ctrl+S`（Mac 為 `Cmd+S`）。

## 備份和還原

下列指令會短暫停止 Docker 版網頁入口與協作服務，產生 MySQL 的文字 SQL 和協作資料的壓縮檔，然後恢復服務。

```powershell
powershell -ExecutionPolicy Bypass -File infra/backup.ps1
```

完成後會列出 `infra/backups/<UTC 時間>/` 路徑，內含 `overdrive.sql` 和 `collaboration.tar.gz`。帶有 `.partial` 的目錄是中斷的備份。備份可能含帳號及工作流程資料，可透過檔案總管複製到你的備份位置。

### 先還原到獨立環境

**S09 注意：** 完整舊版資料庫備份應先還原到未執行 S09 init 的全新隔離 MySQL instance，再依 [S09 安全升級](../docs/DATABASE_ARCHITECTURE.md) 驗證與登記版本。以下原 Compose 復原流程只適用已核對結構及備份內容的獨立同版環境，不應將舊版完整備份直接覆寫到 S09 已初始化的資料庫。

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
docker compose -p overdrive-recovery -f infra/compose.yaml up --build --wait
```

開啟 `http://127.0.0.1:8089` 檢查網站及資料。完成後，可停止復原環境並清掉本次 PowerShell 設定。

```powershell
docker compose -p overdrive-recovery -f infra/compose.yaml down
Remove-Item Env:OVERDRIVE_WEB_PORT, Env:OVERDRIVE_MYSQL_PORT
```

### 匯入原 Windows MySQL 資料

S09 使用 Workbench 的 **Data Export** 備份完整 `overdrive` schema（不是只有三張表），並依 [S09 安裝與升級說明](../docs/DATABASE_ARCHITECTURE.md) 在未初始化的獨立 MySQL instance 還原及驗證，再執行對應 Migration。不要直接覆寫已初始化的資料庫或省略會員、權限、Yjs、金流資料。原網站的瀏覽器資料仍保留，後續依 S10 規劃處理。
