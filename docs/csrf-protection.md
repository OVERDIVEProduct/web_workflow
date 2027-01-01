# API 來源驗證與 CSRF 防護

主 API 的瀏覽器寫入請求由 `security/requestOrigin.js` 在路由業務處理前驗證 Origin。不論是否已有 Cookie，登入、註冊與寫入 API 都適用。付款通知與體驗房間 Webhook 的伺服器對伺服器例外詳見下表。來源通過後仍須執行原有身分、權限、ACL、配額及資料驗證。

## 來源規則

- 寫入請求必須有單一、合法、完整序列化的 HTTP／HTTPS Origin，並精確命中白名單。
- 缺少 Origin、`null`、空值、多值、重複標頭、帳密、路徑、query、fragment 及非白名單來源均回傳 `403 {"code":"CSRF_ORIGIN_DENIED"}`，不輸出原始來源或白名單。
- 協定、主機及非預設埠均參與比對。請求須符合瀏覽器序列化格式；例如 HTTPS 的預設 443 不另外列出。白名單設定可去除外側空白、根目錄斜線及標準化預設埠，不接受路徑、萬用字元或不明格式，設定無效時停止啟動。
- 沒有 Referer、Host、X-Forwarded-Host 或 Sec-Fetch-Site 的替代放行規則。合法 Cookie 不能代替來源驗證。
- GET／HEAD 查詢維持既有身分與權限驗證。OPTIONS 有 Origin 時須合法；無 Origin 可得到無業務副作用的 204。CORS 只對合法 Origin 回傳憑證允許標頭，實際寫入另經伺服器檢查。
- 被拒絕的內容以串流排空，不解析 JSON，不查 session、不執行密碼運算、不建立 Cookie、不寄信、不寫資料或配額。
- CLI／測試程式須自行帶上已設定的合法 Origin；Origin 不是非瀏覽器客戶端的身分憑證。

## 路由盤點

下表的「共用」代表主 API 的前置驗證；「模組」表示獨立使用該模組時仍執行相同來源判斷。唯讀請求沒有因本次新增寫入來源要求。

| 路由／操作 | Cookie 或狀態 | 防護與例外 |
|---|---|---|
| POST `/api/register` | 建立帳號及登入 session，可替換既有 Cookie | 共用，未登入也檢查 |
| POST `/api/account/verify` | 密碼登入、session 替換 | 共用，防止 Login CSRF |
| POST `/api/auth/logout`、`/api/account/logout` | 撤銷 session、清 Cookie、通知連線失效 | 共用 |
| PUT `/api/account/profile` | Cookie 身分、修改名稱 | 共用；保留 session 與內容驗證 |
| PUT `/api/account/password` | 修改密碼、撤銷其他 session | 共用；保留目前密碼驗證 |
| PUT `/api/account/avatar` | Cookie 身分、寫入圖像 | 共用；保留大小與格式驗證 |
| PUT `/api/account/onboarding` | Cookie 身分、修改導覽進度 | 共用；保留 account 一致性驗證 |
| POST `/api/account/password-reset/request` | 可未登入；預留配額、建立 token、寄信 | 共用；保留修訂 016 冷卻與配額 |
| POST `/api/account/password-reset/complete` | 重設 token 授權、修改密碼、撤銷 session | 共用；保留 token 交易驗證 |
| GET `/api/account/session`、`/api/auth/board-session`、profile、avatar、onboarding | 查詢登入／帳號資料 | 原有身分與權限；無新增寫入 |
| GET `/auth/google` | 產生 OAuth state Cookie、導向 Google | 瀏覽器導向特例；尚未建立登入 session |
| GET `/auth/google/callback` | 驗證 state、交換授權碼、建立 session 或驗證 handoff | 不要求 Origin；必須通過既有 OAuth state、授權碼及 ID token 驗證 |
| GET `/api/auth/google/verification` | 讀取有效 handoff 的驗證資訊 | 唯讀；保留 handoff 驗證 |
| POST `/api/auth/google/verification` | 消耗驗證碼、建立登入 session | 共用；保留簽章、期限、次數與交易驗證 |
| `/api/auth/google/session` | 已無前端呼叫端，也無 handoff 產生端 | 舊 GET 交換已停用，410，不設定 Cookie、不建立 session；其他方法先遵守共用來源規則 |
| POST `/api/notifications`、`/api/comment-notifications` | Cookie 身分、標記已讀 | 共用；保留 account 與資源核對 |
| POST／PUT／PATCH／DELETE `/api/boards` 及子路由 | 建立、匯入、修改、刪除、收藏 | 共用；保留白板 ACL、版本與交易 |
| 白板 sharing、guests、email-registration、access-requests；board-guest-invitations | 會員分享、邀請、申請、決策 | 共用＋模組；Email 查詢雖為 POST 亦須來源驗證 |
| PATCH ownership、POST ownership/preview | 轉移歸屬／預覽 | 共用＋模組；預覽 POST 同樣驗證 |
| `/api/teams`、`/api/team-invitations` 的寫入 | 團隊、成員、邀請及接受／拒絕 | 共用＋模組；保留 expectedAccountId 與角色驗證 |
| `/api/projects` 的寫入 | 專案及成員異動 | 共用＋模組；保留 expectedAccountId 與角色驗證 |
| POST `/api/orders`、`/api/orders/:id/payments` | Cookie 身分、建單或付款 | 共用＋付款模組較窄的 appOrigin 限制 |
| POST `/api/payments/ecpay/notify` | 伺服器通知，不使用 Cookie 身分授權 | 豁免瀏覽器來源檢查，繼續格式、CheckMacValue、訂單／金額等驗證 |
| GET 付款目錄、訂單、明細及 entitlements | 查詢；訂單與授權需會員驗證 | 保留原本付款模組來源／身分規則 |
| POST `/diagnostics/client` | Cookie 身分、寫入有限診斷事件 | 共用；保留啟用開關及限流 |
| POST `/api/demo/rooms`、房間加入與管理、留言、結果、密鑰管理、`/api/demo/runs`、`/api/demo/steps`、`/api/demo/discord/test` | 體驗白板操作，不依賴帳號 Cookie | 共用來源檢查與模組限流，房間操作另驗證角色與個人憑證 |
| GET／POST `/api/demo/hooks/:roomId` | 外部呼叫[體驗房間 Webhook](demo-whiteboard.md)，不採用 Cookie 身分 | 限完整的 43 字元房號路徑。無 Origin 的 POST 僅接受指定格式的 Bearer 授權。兩種方法都要驗證密鑰、方法和房間狀態，拒絕跨站請求，有 Origin 時須命中白名單 |
| GET `/api/demo/rooms/:id` | 以 capability 查詢 | 允許原有無 Origin 的同源唯讀請求；有 Origin 時使用共用格式／白名單判斷 |
| PUT `/api/members/:id` | 舊會員寫入入口 | 共用來源防護；其缺少 session／擁有者驗證是獨立既有權限問題，需另案處理 |
| PUT `/api/workflows/:id` | 舊 Workflow 持久化入口已關閉 | 仍不開放；寫入先經來源檢查，再維持既有 503 |
| 已退場匿名／訪客路由 | 不再建立匿名資料 | 寫入先經來源檢查，合法來源維持原有 410 |
| 執行服務 `/api/boards/:id/runs`、steps、cancel | Cookie／ACL、啟動或取消執行 | 獨立服務的 Board Run 模組使用同一來源判斷；查詢可缺 Origin，有 Origin 必須合法 |
| 執行服務舊本機／公開入口 | 僅明確本機開發模式，正式部署關閉 | 保留既有本機門檻；不新增 Cookie 或 Origin 豁免 |

WebSocket 協作／metadata／run-events 不是本次新增的 HTTP 寫入例外，繼續採各自的來源、session 與 ACL 檢查；示範 WebSocket 改用同一 Origin 格式判斷。

## OAuth 與付款例外

OAuth 使用瀏覽器導向，不能要求回呼一定帶 Origin。state 必須與 server 產生的 43 字元 base64url 值相符；空值、錯誤長度或非 ASCII 值只會拒絕，不會觸發比較長度例外。既有 callback／驗證碼 POST 建立 session 的流程保留。未使用的 GET session 交換直接停用，沒有新增替代入口。

付款豁免只比對 POST 與完整 pathname `/api/payments/ecpay/notify`。尾斜線、額外尾段、相似名稱及其他方法均不享有寫入豁免。付款通知不依賴 Cookie，來源豁免後仍須付款內容驗證；合法來源的一般付款請求還須符合付款 appOrigin，不會因主 API 白名單較寬而放寬。

## CSRF token 評估

現有前端以 fetch 傳送帳號與資源寫入，瀏覽器可提供 Origin；寫入缺少 Origin 一律拒絕。OAuth 採 state，付款通知採既有通知驗證，沒有需要放行缺少 Origin 的一般瀏覽器寫入流程。因此本次不新增 CSRF token、儲存表或金鑰。將來若引入此類流程，須先設計與 session 綁定的 token 防護並更新例外清單。

## 來源與部署設定

主 API 白名單由 `API_CORS_ORIGIN`、`OVERDRIVE_BOARD_ALLOWED_ORIGINS`、`GOOGLE_OAUTH_FRONTEND_URL` 及已啟用付款設定的 appOrigin 組成；非 production 才加入 localhost／127.0.0.1:5173。付款與執行服務仍保留各自的較窄限制。

- 本機 `dev:local` 已設定兩個本機前端來源。
- Cloudflare 啟動腳本已以實際前端網址設定來源；重建通道後須重啟相符設定。
- Vite `/backend` 的 changeOrigin 只改 Host，不改瀏覽器 Origin；測試驗證直接及 Cloudflare 模式都保留非法來源，讓 API 拒絕。
- Docker Nginx 現有 proxy 設定保留 Origin；本次不新增覆寫。Docker／Cloudflare 正式連線仍需部署環境驗收。
- 不將任意 Host、轉送標頭或請求來源動態加入白名單。設定值只放 origin，不含頁面路徑。

## 前端與驗收

共用 `features/security/csrf.ts` 只將 403 且代碼為 `CSRF_ORIGIN_DENIED` 的回應轉為中英文來源錯誤，其他 403 保留原權限處理。帳號、白板、團隊、分享、付款、導覽與示範等 HTTP 呼叫共用此處理；登出遭拒保留本機登入資料，避免顯示已登出但伺服器 session 仍存在。

測試指令：`npm run test:csrf`、`npm run test:csrf:mysql`、`node apps/web/test/browser/csrf.browser.mjs`、`node --test apps/web/test/auth-proxy.test.mjs` 及 `npm run check`。MySQL 測試自行建立隨機埠實例並啟動實際 server.js，不讀取個人 .env；SMTP 為本機立即拒絕的替身，不寄出真實郵件。

實測包含 Origin 單元／HTTP、合法帳號流程、整份資料庫副作用比對、OAuth redirect／錯誤 state／有效驗證碼 handoff、精確付款例外、既有付款與 ACL 回歸、中英文 390／1440px 表單拒絕與重試、登出拒絕保留身分及 Vite 代理。外部 Google 授權碼交換與真實付款供應商通知，以及 Docker／Cloudflare 實際部署未連線驗證。

本次結果：72 項相關單元／HTTP／權限與付款回歸、9 項實際 API 隔離 MySQL 測試、11 項既有重設密碼隔離 MySQL 測試、Vite 代理測試，以及 CSRF／登入限流／忘記密碼瀏覽器測試均通過。TypeScript 與資料庫專案檔案檢查通過；以專案 Node 腳本及本機 TypeScript CLI 執行對應檢查，未更動 NVM 信任設定。沒有操作個人或共用資料庫。
