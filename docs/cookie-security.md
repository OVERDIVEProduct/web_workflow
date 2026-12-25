# Cookie 安全設定與驗收

`apps/api/src/security/cookies.js` 統一處理 Session、OAuth state、驗證交接的建立與清除。`server.js` 在建立資料庫連線池、OAuth client 或開放服務前驗證政策。不新增金鑰、不修改資料庫結構，不清除或重設既有資料。

## 屬性與期限

| Cookie | 屬性 | 期限 |
|---|---|---|
| overdrive_account_session | Path=/、HttpOnly、SameSite=Lax；HTTPS 模式含 Secure | 未記住登入省略 Max-Age；記住登入、註冊及 Google 登入沿用 30 天 |
| google_oauth_state | 同上 | 600 秒 |
| google_verification_handoff | 同上 | 300 秒 |

不設定 Domain；瀏覽器限定目前主機。清除使用相同屬性與 Path，加上 Max-Age=0 及已過期的 Expires。未使用的 google_login_handoff 不重新啟用。SameSite=Lax 配合 Google 的跨站頂層 GET callback，原有 Origin／state／handoff 驗證繼續執行。

登出同時清除上述三種 Cookie，避免留下正在進行的 OAuth／驗證交接。原有伺服器 session 撤銷流程保留。

## 啟動規則

`GOOGLE_COOKIE_SECURE` 必須明確為小寫 `true` 或 `false`；缺少、空值、拼錯及其他值均停止啟動，以 `[Cookie]` 中英文錯誤說明修正方式，不輸出 Cookie、token 或機密設定。

- `NODE_ENV=production` 必須為 `true`。
- `false` 僅限 `NODE_ENV=development`，且所有已宣告對外網址均為 HTTP loopback（localhost、127.0.0.1、[::1]），至少宣告一個網址。Cloudflare ingress 模式不能使用 false。
- `true` 模式的已宣告對外網址全部必須為 HTTPS，不因內部 API 走 HTTP 而關閉 Secure。
- 檢查 API_CORS_ORIGIN、OVERDRIVE_BOARD_ALLOWED_ORIGINS、GOOGLE_OAUTH_FRONTEND_URL、APP_PUBLIC_URL、GOOGLE_OAUTH_REDIRECT_URI、PASSWORD_RESET_FRONTEND_URL。origin 欄位不能帶路徑；callback／reset URL 可含路徑。拒絕非 HTTP(S)、帳密及無效 URL，不回顯實際值。
- API_BIND_HOST、Host、X-Forwarded-Proto 等請求資訊不能降低 Cookie 政策；Docker 的 API 可在私有網路綁定 0.0.0.0，公開 HTTPS 入口仍送出 Secure Cookie。
- `/healthz` 僅公開 secure／localHttp 布林值供啟動腳本核對，不回傳來源清單或任何 Cookie 值。

## 本機 HTTP

使用 `npm run dev:local`。啟動腳本明確指定 development、Secure=false 與本機網址；已啟動 API 也必須通過 Cookie 模式健康檢查，舊版或不同模式的 API 會要求停止後重啟。腳本結束還原改動的 Cookie 與公開網址環境變數。

若直接啟動 API，設定範例為：

```dotenv
NODE_ENV=development
GOOGLE_COOKIE_SECURE=false
GOOGLE_OAUTH_FRONTEND_URL=http://127.0.0.1:5173
GOOGLE_OAUTH_REDIRECT_URI=http://127.0.0.1:8787/auth/google/callback
API_CORS_ORIGIN=http://127.0.0.1:5173
OVERDRIVE_BOARD_ALLOWED_ORIGINS=http://127.0.0.1:5173
```

其他已設定的 APP_PUBLIC_URL、重設網址也必須為 HTTP loopback；不要混用正式站網址。`.env.example` 的 development／false 只供本機使用。

## 正式 HTTPS 與 Docker

正式設定使用 production／true，並將所有對外網址改為實際 HTTPS 入口，例如：

```dotenv
NODE_ENV=production
GOOGLE_COOKIE_SECURE=true
GOOGLE_OAUTH_FRONTEND_URL=https://app.example.com
GOOGLE_OAUTH_REDIRECT_URI=https://app.example.com/backend/auth/google/callback
API_CORS_ORIGIN=https://app.example.com
OVERDRIVE_BOARD_ALLOWED_ORIGINS=https://app.example.com
APP_PUBLIC_URL=https://app.example.com
PASSWORD_RESET_FRONTEND_URL=https://app.example.com/reset-password
```

`infra/compose.yaml` 的 API 明確固定 production／true，不從開發用 .env 繼承 Cookie=false；如以其他覆寫檔改為 production／false，API 仍停止啟動。主 API 與執行服務不再自動加入 loopback 開發來源。固定網域 Compose 同樣使用 production／true。

本機 Docker 使用：

```powershell
powershell -ExecutionPolicy Bypass -File infra/start.ps1
# 等同在原設定上加上明確的本機 HTTP 覆寫：
docker compose -f infra/compose.yaml -f infra/compose.local.yaml up --build --wait
```

該覆寫檔僅將 API 切為 development／false，設定所有 API 對外網址為 loopback，並同步執行服務的本機來源。不得合併到公開通道。`infra/start.ps1 -Ngrok` 使用原正式 Compose；必須先提供 HTTPS 網址設定。沒有啟動或更新任何使用者資料庫。

Docker 本機 Google 登入請使用設定的 canonical 前端 `http://127.0.0.1:8088`（或設定的新埠），並在 Google Cloud Console 登記同一個 callback。localhost 與 127.0.0.1 不共用 Cookie，不能在流程中途切換主機名稱。

## Cloudflare Quick Tunnel

`npm run dev:cloudflare` 先取得公開 HTTPS URL，再明確設定 Secure=true、前端來源、OAuth callback、重設密碼及付款前端網址，之後啟動 API。API 健康檢查必須確認 secure=true。完成或失敗時還原環境變數；不從本機 .env 繼承 false。Google Cloud Console 仍需登記對應的 callback，臨時網址不會自動取得 Google 授權。

## 部署轉換

既有 Cookie 的屬性保存在瀏覽器，改伺服器設定不會回溯修改每位使用者已保存的 Cookie；重新登入／登出會以新屬性覆寫或清除。部署應維持公開 HTTPS 入口，不能期待 Secure 屬性代替入口的 HTTPS 設定。本次不批次撤銷既有 session，也不更改登入期限。

## 測試與公開 HTTPS 驗收

```powershell
npm run test:cookies
npm run test:cookies:mysql
npm run test:csrf:mysql
npm run test:cookies:public
```

MySQL 測試自行建立隨機埠、一次性資料庫及實際 API，不讀取個人 .env、不連既有資料庫。瀏覽器驗證註冊、session 回送、HttpOnly、記住登入、OAuth state 建立／清除、驗證碼交接完成與登出。驗證碼 handoff 是測試建立的有效簽章，不執行外部 Google 授權碼交換。

公開測試需已安裝並可連線的 ngrok（可用 NGROK_PATH 指定）與 Chrome（可用 CHROME_PATH 指定）。它建立自己的暫時通道，只連到隔離 API，使用合成帳號；結束後關閉通道、API 與隔離實例。不連現有正式站、不寄出郵件、不輸出 Cookie 值。

本次已透過 ngrok 的公開 HTTPS → 內部 HTTP → 隔離實際 API，以真實瀏覽器完成 Secure Cookie 的接收、保存、回送及清除；註冊、一般／記住登入、OAuth state 與驗證交接完成皆通過。第一次受限連線無法建立通道，取得執行授權後重試通過。Cloudflare 實際通道、Docker 容器啟動及外部 Google 授權碼交換另列為未實測，不與此次 ngrok HTTPS 驗收混淆。

結果：48 項相關單元／HTTP／啟動與安全回歸測試、23 項隔離 Cookie／CSRF／重設密碼整合測試、公開 HTTPS 測試均通過。PowerShell 啟動腳本語法及既有 API Cookie 模式不符時的拒絕行為通過；TypeScript、資料庫專案檔案及 Git 空白檢查通過。實際以對應 Node 腳本與 TypeScript CLI 執行，沒有修改 NVM 信任設定或使用者資料庫。
