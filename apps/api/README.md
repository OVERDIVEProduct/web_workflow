# API

目前提供最小的 workflow API 與測試用會員資料 API，使用 MySQL `overdrive.workflows`、`overdrive.members` 資料表。

## 本機設定

在專案根目錄建立 `.env.local`，或在啟動 API 的終端機設定環境變數：

```text
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=overdrive
MYSQL_USER=overdrive_app
MYSQL_PASSWORD=請填入建立帳號時的密碼
PORT=8787
API_CORS_ORIGIN=http://127.0.0.1:5173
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
