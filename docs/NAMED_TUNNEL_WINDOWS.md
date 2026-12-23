# Windows：專案 Named Tunnel

固定網址 `https://overdrive.dpdns.org`，Cloudflare Tunnel 名稱 `overdrive`。獨立使用 `infra/compose.named-tunnel.yaml` 與 Compose 專案 `overdrive-v2-named`，從目前 checkout 建置。Local、ngrok、Quick Tunnel 原腳本保留。

## 架構與資料庫

```text
overdrive.dpdns.org → Cloudflare → cloudflared → http://gateway:8081
  → Main API / Execution API → host.docker.internal:3306
```

- 沿用現有 Windows MySQL 8.4 的 3306，不建立 MySQL 容器、資料卷、帳號或資料表，不初始化、不升級。
- Docker 的 localhost 是容器本身，因此後端使用 `host.docker.internal:3306`。Docker Desktop 必須能到達主機 MySQL，應用帳號也須允許該來源；若出現 refused／access denied，先確認監聽、防火牆與帳號來源。不要把 3306 開放到網際網路或改用 root。
- 此部署的 Windows MySQL `SYSTEM` 時區為 UTC+8；API、Execution 與資料庫預檢容器透過共用環境設定使用 `TZ=Asia/Taipei`，讓 mysql2 的日期讀寫與 MySQL `NOW()` 一致。否則 UTC 容器寫入的 Google 驗證碼到期時間會被誤判為已過期。若更換資料庫主機時區，須重新核對兩端時間；本設定不修改 MySQL 全域時區或既有資料。更新後重新執行 StartLocal、Connect，並重新發起 Google 登入取得新驗證碼。
- 啟動前唯讀核對 MySQL 8.4、現行 S14 完整結構及 Ledger，不符即停止。既有未知結構先備份、確認可還原，依 [資料庫操作](DATABASE_ARCHITECTURE.md) 處理；不可把全新初始化 SQL 當升級工具。
- 本機網站 `http://127.0.0.1:8089` 供健康檢查，登入請用固定 HTTPS 網址（Cookie 為 Secure）。Local 的 5173 保留。
- 正式與範例協作由 Main API 提供，不需額外啟動舊的獨立協作服務。付款可透過本模式的 `settings.env` 明確啟用，僅支援綠界 stage 測試付款。

## 1. 本機憑證

在 board_v2 專案根目錄執行：

```powershell
Set-Location 'C:\Users\user\Documents\Codex\board_v2\web_workflow'
powershell -ExecutionPolicy Bypass -File infra/named-tunnel.ps1 -Action Setup
```

工具複製範例成 `infra/secrets/named-tunnel/settings.env`，並隱藏輸入現有 MySQL 應用帳號密碼及 Tunnel Token。Token 僅貼 Cloudflare Docker 指令 `--token` 後的值，不貼整行指令；不會覆寫已有檔案。要更新單一憑證時，自行移走該檔再跑 Setup，不可刪資料庫或資料卷。

編輯 `settings.env`：

| 設定 | 填入 |
| --- | --- |
| `NAMED_MYSQL_DATABASE` | 現有且符合 S14 的資料庫名稱 |
| `NAMED_MYSQL_USER` | 專用應用帳號，不用 root；密碼在 `mysql-app.txt` |
| `NAMED_GOOGLE_OAUTH_CLIENT_ID`／`NAMED_GOOGLE_OAUTH_CLIENT_SECRET` | Google OAuth 憑證 |
| `NAMED_SMTP_*` | 寄信設定，包含有效 `NAMED_SMTP_FROM` |
| `ECPAY_ENABLED` | 設為 `true` 啟用測試付款；預設 `false` |
| `ECPAY_ENV`／`ECPAY_MERCHANT_ID` | `stage`／官方 AIO 測試商店 `3002607` |
| `ECPAY_HASH_KEY`／`ECPAY_HASH_IV` | 官方 AIO 測試憑證，僅存於本機設定檔 |

金流設定由 `infra/secrets/named-tunnel/settings.env` 讀取，不讀根目錄 `.env`。付款通知固定為 `https://overdrive.dpdns.org/backend/api/payments/ecpay/notify`，由 Gateway `/backend/` 代理至 Main API。更新設定後需重建 API 容器（單純 restart 不會載入新的環境變數）；在既有服務運行時可執行下列指令，只更新 API：

```powershell
docker compose --project-name overdrive-v2-named --env-file infra/secrets/named-tunnel/settings.env -f infra/compose.named-tunnel.yaml up -d --no-deps --wait api
```

確認 `/backend/api/payments/catalog` 回傳 `enabled: true`，登入後重新開啟範本解鎖視窗。僅開啟按鈕不代表付款完成；仍需以測試卡驗證付款通知、訂單及測試授權，不得用正式卡。

Google Cloud Console 的 Web OAuth「已授權的重新導向 URI」新增：

```text
https://overdrive.dpdns.org/backend/auth/google/callback
```

保留原 Local／ngrok 回呼。Named 模式自行設定來源、密碼重設網址、Secure Cookie，不改根 `.env` 或 Quick Tunnel 環境檔。未設定 OAuth／SMTP 時，登入驗證不視為可用。

`infra/secrets/` 已排除 Git 與 Docker build context。Token 以 Compose secret 與官方 [`--token-file`](https://developers.cloudflare.com/tunnel/reference/run-parameters/#token-file) 讀取，不放在程序參數或環境變數。不要分享完整 `docker compose config` 輸出，因其仍可能包含 OAuth／SMTP 憑證。

## 2. 先驗證網站

開啟 Docker Desktop（Linux containers）：

```powershell
powershell -ExecutionPolicy Bypass -File infra/named-tunnel.ps1 -Action StartLocal
Invoke-RestMethod 'http://127.0.0.1:8089/backend/healthz'
```

StartLocal 建置目前 checkout、唯讀核對 DB、停止本模式原有的連接器，再啟動 API、Execution、Gateway。若 DB 不符或 8089 衝突會失敗，不自動停其他專案、不修資料。只建置與檢查 DB 可用 `-Action Check`。首次建置需下載映像與 npm 相依。

## 3. 連接固定網址

先確認先前手動啟動的臨時 Named 連接器仍是 `busy_montalcini` 且映像為 cloudflared：

```powershell
docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Networks}}"
# 僅確認是先前的臨時 Named 連接器後執行：
docker stop busy_montalcini
powershell -ExecutionPolicy Bypass -File infra/named-tunnel.ps1 -Action Connect
```

Connect 再次核對 DB，啟動同專案連接器。若其他 cloudflared 容器仍在執行，會要求確認並停止，避免同一 Token 的連接器分流至不同環境；不自動停其他容器。若是其他 Tunnel，先核對用途再處理。

Cloudflare `Networking → Tunnels → overdrive → Routes → Add route → Published application`：

| 欄位 | 值 |
| --- | --- |
| Subdomain | 留空 |
| Domain | `overdrive.dpdns.org` |
| Path | 留空 |
| Service URL | `http://gateway:8081` |
| Additional settings | 保留預設 |

確認網站驗證完成後按 Add route，由 Cloudflare 自動設定 DNS。不要把 MySQL 或容器中的 localhost 當網站入口。Gateway 的 8081 僅在 Docker 網路使用。

cloudflared 使用官方文件的 `cloudflare/cloudflared:latest`；更新映像後應核對版本與連線。`--wait` 只能確認容器及後端狀態，仍需在 Cloudflare 確認 Healthy。

## 4. 管理與驗收

```powershell
powershell -ExecutionPolicy Bypass -File infra/named-tunnel.ps1 -Action Status
powershell -ExecutionPolicy Bypass -File infra/named-tunnel.ps1 -Action Logs
# 只停固定網址入口
powershell -ExecutionPolicy Bypass -File infra/named-tunnel.ps1 -Action StopTunnel
# 停本模式全部容器，保留 Windows MySQL 及舊專案
powershell -ExecutionPolicy Bypass -File infra/named-tunnel.ps1 -Action Stop
```

驗證 HTTPS 首頁、Google 回呼與驗證信、正式會員白板儲存、兩帳號協作、Workflow 執行事件 WebSocket 與重連。設定完成不等於真實 DNS／TLS／DB／SMTP／OAuth 驗收通過。

Local、ngrok、Quick Tunnel 繼續用原有指令。共用 DB 的模式會共用帳號與白板，各網址的 IndexedDB／Local Storage 不共用。切換 Quick Tunnel 前先停止不需使用的 Named 連接器，避免既有 Quick Tunnel 腳本對 cloudflared 程序的檢查阻擋啟動。
