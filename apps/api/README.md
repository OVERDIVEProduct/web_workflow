# API

主 API 使用 MySQL `overdrive` 的 `workflows`、`members` 和 `user_accounts` 資料表。Docker 版由 Nginx 以 `/backend` 為前綴轉送，啟動方式見 [根目錄 README](../../README.md)。

從專案根目錄進行完整本機開發時，建議使用：

```powershell
npm run dev:local
```

這會在 API 尚未啟動時詢問 MySQL 密碼並啟動 API。只有需要單獨開發 API 時，才使用本 README 的手動方式。

流程執行 API 是獨立服務，預設監聽 3001 埠；`dev:local` 與 `dev:cloudflare` 會自動啟動它。若手動啟動：

```powershell
npm run dev:execution
Invoke-WebRequest http://127.0.0.1:3001/health
```

回應應包含 `"ok":true`。

## 本機設定

若要單獨執行 API，可在同一個 PowerShell 設定環境變數，再啟動服務。Docker MySQL 可從本機 `3307` 存取；Windows 開發模式預設使用本機 MySQL 的 `3306`。

```powershell
$env:MYSQL_HOST = '127.0.0.1'
$env:MYSQL_PORT = '3307'
$env:MYSQL_DATABASE = 'overdrive'
$env:MYSQL_USER = 'overdrive_app'
$env:MYSQL_PASSWORD_FILE = (Resolve-Path 'infra/secrets/mysql-app.txt').Path
```

啟動：

```powershell
npm run dev:api
```

健康檢查：

```text
http://127.0.0.1:8787/healthz
```

API：

- `GET /api/workflows/:id`
- `PUT /api/workflows/:id`，body 為 `{ "name": "...", "graph": { "nodes": [], "edges": [] } }`
- `GET /api/members/:id`
- `PUT /api/members/:id`，body 為 `{ "displayName": "..." }`
- `POST /api/register`，接收 `email`、`displayName` 和 `password`
- `POST /api/account/verify`，接收 `email` 和 `password`
