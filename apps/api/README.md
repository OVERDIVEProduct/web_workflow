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

### MySQL 公鑰驗證錯誤

`mysql2` 3.26 起，未使用 TLS 或可信 RSA 公鑰的連線，預設會拒絕擷取伺服器公鑰，並回報 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`，詳見[官方安全公告](https://github.com/sidorares/node-mysql2/security/advisories/GHSA-cc6q-ch5m-cffx)。API 在非 production 模式連到 `127.0.0.1`、`localhost` 或 `::1` 時，預設允許擷取公鑰，支援本機 MySQL 8 的 `caching_sha2_password` 驗證；設定 `MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL=false` 可關閉。Docker Compose 則只在私有 API／MySQL 容器網路明確啟用此選項。

遠端 MySQL 或 `NODE_ENV=production` 預設不開啟公鑰擷取。優先使用 TLS：

```powershell
$env:MYSQL_SSL = 'true'
# 使用私人 CA 時才需要指定；公開可信 CA 可省略。
$env:MYSQL_SSL_CA_FILE = 'C:\path\to\mysql-ca.pem'
npm run dev:api
```

TLS 會驗證憑證，不會在驗證失敗後退回未加密連線。也可經可信管道取得 MySQL 的 RSA 公鑰，設定 `$env:MYSQL_SERVER_PUBLIC_KEY_FILE = 'C:\path\to\mysql-public-key.pem'`；公鑰驗證僅保護密碼交換，完整連線加密仍需 TLS。只有確認網路可信且無法使用前述方式時，才手動設定 `$env:MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL = 'true'`，因為未驗證的公鑰可能被網路上的攻擊者替換。

以上設定需在啟動 API 的同一個 PowerShell 中設定。`apps/api/.env.example` 僅為範本，`npm run dev:api` 不會自動載入 `.env` 檔。

API：

- `GET /api/workflows/:id`
- `PUT /api/workflows/:id`，body 為 `{ "name": "...", "graph": { "nodes": [], "edges": [] } }`
- `GET /api/members/:id`
- `PUT /api/members/:id`，body 為 `{ "displayName": "..." }`
- `POST /api/register`，接收 `email`、`displayName` 和 `password`
- `POST /api/account/verify`，接收 `email` 和 `password`
