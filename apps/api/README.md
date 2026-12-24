# API

## 登入與註冊安全 / Authentication security

`POST /api/account/verify` 與 `POST /api/register` 在帳號查詢及密碼運算前檢查限制。IP 在讀取本文前計數，包含無效 JSON；Email 在解析本文後去首尾空白及轉小寫後計數。不論帳號是否存在，皆採相同規則。登入與註冊額度獨立。

| 設定 | 預設 | 用途 |
| --- | --- | --- |
| `AUTH_LOGIN_WINDOW_MS` | 900000 | 登入固定區間 15 分鐘 |
| `AUTH_LOGIN_ACCOUNT_LIMIT` | 10 | 每帳號登入嘗試 |
| `AUTH_LOGIN_IP_LIMIT` | 100 | 每來源登入請求 |
| `AUTH_REGISTER_WINDOW_MS` | 3600000 | 註冊固定區間 1 小時 |
| `AUTH_REGISTER_ACCOUNT_LIMIT` | 5 | 每 Email 註冊嘗試 |
| `AUTH_REGISTER_IP_LIMIT` | 20 | 每來源註冊請求 |
| `AUTH_COOLDOWN_BASE_MS` | 1000 | 第 3 次失敗後冷卻 1 秒，之後倍增 |
| `AUTH_COOLDOWN_MAX_MS` | 30000 | 冷卻上限 30 秒，不超過區間到期時間 |
| `AUTH_RATE_MAX_ENTRIES` | 50000 | 帳號／來源計數項目總上限 |

超限回傳 `429`、整數秒 `Retry-After`，JSON 為 `{ code: "AUTH_RATE_LIMITED", retryAfter: seconds }`。既有 4 次密碼運算併發保護回傳 `AUTH_BUSY`，建議 1 秒後重試。前端提供繁中／英文提示及冷卻按鈕。成功只清除該帳號失敗連續次數與冷卻，不補回帳號或 IP 額度。400／401／409 算失敗，伺服器故障及忙碌不增加失敗連續次數。遭拒請求不延長原區間，到期後可重試。

**儲存限制：**計數為單一 API 程序內的有界記憶體狀態，重啟會清除，各實例互不共用。需要多實例或重啟保留時，須先改用支援原子計數的共用儲存。本次沒有 MySQL 結構異動。容量耗盡時不淘汰有效限制，新 key 回傳 429、建議 60 秒後再試；尚未釋出容量時仍可能遭拒。共用 NAT 出口會共用 IP 額度，因此 IP 門檻比帳號門檻寬。

**可信來源：**API 預設只採 socket IP。`AUTH_TRUSTED_PROXIES` 可填逗號分隔的確切 IP，不接受萬用字元。`AUTH_TRUSTED_PROXY_HOSTS` 僅供受控私有 DNS（Compose 的 `gateway`），每 5 秒重查，解析失敗即撤銷該次信任。只有可信 peer 可提供單一有效 `X-Overdrive-Client-IP`；API 不接受任意 XFF、Forwarded 或 CF 標頭。無效專用標頭退回 peer IP。

- `dev:local`／`dev:cloudflare` 設定 loopback Vite 信任。Vite 移除訪客來源標頭後覆寫專用標頭；只有 Cloudflare 腳本啟用 `OVERDRIVE_CLOUDFLARE_INGRESS=1`，且只對 loopback 的 cloudflared 接受 CF 來源。Vite 須維持綁定 `127.0.0.1`；本機程序屬於信任邊界。單獨啟動 Vite／API 時須明確設定 `AUTH_TRUSTED_PROXIES=127.0.0.1,::1`。環境設定不會套用到已啟動的舊程序，須確認後重啟。
- Docker API 不對外映射埠，僅信任 gateway。Nginx 的 80 埠使用 socket IP；8081 只供既定 ngrok／Cloudflare Tunnel，取它們附加的**最後一個** XFF 來源，並覆寫專用標頭。不得公開映射 8081、讓訪客直接連入或讓其他未驗證代理使用。來源行為依 [ngrok 文件](https://ngrok.com/docs/gateway/endpoints/http#upstream-headers)及 [Cloudflare 文件](https://developers.cloudflare.com/fundamentals/reference/http-headers/)。不得啟用移除訪客 IP 的轉換；新增 CDN、Worker 或代理層時須重新驗證信任鏈。

**安全紀錄：**事件固定輸出至 API stderr，不受 `OVERDRIVE_DIAGNOSTICS` 影響。僅包含時間、操作、結果、HTTP 狀態、限制原因、重試時間及程序隨機金鑰產生的 HMAC 帳號／來源識別。金鑰不落盤，重啟後識別改變。不輸出原始 Email、IP、密碼、Cookie、Session token、本文或例外。每分鐘最多 300 筆，下一分鐘有事件時回報抑制數量。日誌存取與保留由部署系統管理，不提交真實日誌。

驗收指令：

```powershell
node --test apps/api/test/authRateLimiter.test.js apps/api/test/clientIp.test.js apps/api/test/securityEvents.test.js apps/api/test/authRateLimit.http.test.js
node apps/web/test/browser/auth-rate-limit.browser.mjs
node --test apps/web/test/auth-proxy.test.mjs
npm run check
```

HTTP 測試使用隔離臨時伺服器、模擬時鐘與無資料庫流程；瀏覽器以模擬 429 驗證兩種語言的登入／註冊。部署驗收另須經實際 Vite、Nginx 與通道，確認不同來源識別不同、偽造標頭不改變來源，以及超限後未建立帳號或 Session。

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

登入、註冊、帳號修改與其他寫入 API 的來源規則、OAuth／付款例外、完整路由盤點及測試方式，請見 [CSRF 防護](../../docs/csrf-protection.md)。

Session、OAuth state 與驗證交接的共用 Cookie 政策、啟動檢查及本機／正式部署方式，請見 [Cookie 安全設定](../../docs/cookie-security.md)。
