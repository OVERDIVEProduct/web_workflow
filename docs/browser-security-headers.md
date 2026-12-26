# 瀏覽器安全標頭與 CSP

不修改 MySQL、Migration、Google／綠界／Cloudflare 金鑰或 TLS 私鑰。
不新增報告資料表或公開 CSP 接收 API，不自動部署、不重建 Tunnel、不調整 Cloudflare 後台。

## 政策來源與目前階段

- 共用政策：`packages/shared/src/browserSecurity.js`。
- 部署設定：`infra/nginx/browser-security.settings.json`，不包含秘密。
- Nginx 產物：`infra/nginx/00-browser-security.conf`，使用 HTTP 層級的 `add_header ... always`，
  由兩個 server 及所有 location 繼承。勿在子層加入 `add_header` 而漏掉共用標頭。
- Vite：`apps/web/browserSecurityPlugin.ts` 在 dev／preview 送出回應前套用政策，
  涵蓋代理、重新導向及錯誤回應，保留多個 Set-Cookie。
- Docker：映像及 Compose 既有 `./nginx` 掛載都包含設定；web 建置複製同一份 settings。

目前 `mode: "report-only"`：

| 標頭 | 行為 |
| --- | --- |
| `Referrer-Policy: no-referrer` | 正式生效 |
| `X-Content-Type-Options: nosniff` | 正式生效 |
| `X-Frame-Options: DENY` | 正式生效，不提供 iframe 嵌入 |
| `Content-Security-Policy: frame-ancestors 'none'` | 防嵌入正式生效 |
| `Content-Security-Policy-Report-Only` | 完整資源政策先觀察，不阻擋資源 |
| `Strict-Transport-Security: max-age=300` | 僅對受信任 Tunnel 的 HTTPS 請求送出，初始 5 分鐘 |

相容 Nginx 1.28，不使用 1.29 才提供的 `add_header_inherit`。
Gateway 統一管理政策，移除 upstream 的同名標頭，避免多份政策交集意外擋住功能。
Cloudflare／ngrok 在 gateway 之外產生的錯誤或 OAuth 頁面不受此設定控制，須另行檢查。

## 來源盤點

| 指令／功能 | 允許內容與依據 |
| --- | --- |
| `default-src` | `'self'`，不開放任意網域 |
| `script-src` | 正式建置只允許 `'self'`，不開啟 unsafe-eval／行內腳本 |
| `script-src-attr` | `'none'`，不允許 HTML 行內事件處理器 |
| `style-src` | `'self' 'unsafe-inline'`，供 React／React Flow 行內樣式使用，不連帶放寬腳本 |
| `img-src` | `'self' data: blob:`，同源圖示、頭像、留言縮圖及上傳預覽 |
| `font-src` | `'self'`；目前未載入外部字型，系統字型維持原行為 |
| `connect-src` | `'self'`、實際頁面 authority 的明確 WS／WSS，以及設定中的公開／額外 API 來源 |
| 展示版瀏覽器 Fetch | YouBike 的 `tcgbusfs.blob.core.windows.net`、`jsonplaceholder.typicode.com`、`httpbin.org` 的 HTTPS origin，與既有展示白名單一致 |
| `form-action` | `'self' https://payment-stage.ecpay.com.tw`，對應現行綠界測試付款表單 |
| Google OAuth | 按鈕先導向同源 `/backend/auth/google`，後端 302 到 Google；不額外放行未使用的第三方腳本 |
| `frame-src`／`object-src` | `'none'`，目前無第三方 iframe／外掛需求 |
| `base-uri`／`worker-src`／`manifest-src` | `'self'` |

Worker 的伺服器端 HTTP Request（例如 Discord Webhook）不受頁面 CSP 管理。
瀏覽器直接 Fetch 才受 `connect-src` 限制；不改後端對外請求及 CORS。
目前付款只支援 stage，不預先放行未使用的正式付款網域。

`publicOrigins` 使用正式 HTTPS origin，目前為 `https://overdrive.dpdns.org`。
**第一個 origin 也是 Nginx HTTP→HTTPS 的標準目的地**。其他部署須改成自己的入口，
不要沿用別人的網域；不同環境應有獨立設定，不把所有開發來源加進正式政策。
此設定亦處理 Tunnel 把 Host 改寫成 localhost 的 WSS 白名單需求。

## Quick Tunnel 與開發差異

Quick Tunnel 直接連 Vite，修改 Nginx 不會涵蓋它。本次已接入 Vite middleware：

- 驗證實際 Host 為安全的主機／埠格式，明確列出同主機 WS／WSS，
  不寫死某次臨時網址，也不使用 `wss:` 全網域放行；既有 `allowedHosts` 不放寬。
- 額外來源使用 `OVERDRIVE_BROWSER_CONNECT_ORIGINS`，逗號分隔完整 origin。
  拒絕路徑、query、帳密、萬用字元及不支援的協定。
- 啟動程序及 Vite 解析後 dotenv 中的絕對 `VITE_API_BASE_URL`、`VITE_COLLAB_WS_URL`、`VITE_EXEC_API_URL`
  都會取出 origin 加入；相對路徑維持同源。額外來源仍須以 Report-Only 驗證。
- dev 為 Vite／React Refresh 必要行內 module script 加入開發例外；preview／Nginx 正式政策沒有此例外。
- `OVERDRIVE_BROWSER_CSP_MODE=enforce` 可在隔離 Vite 環境驗證，不會關閉基本標頭。
- 僅在 `OVERDRIVE_CLOUDFLARE_INGRESS=1`、直接 peer 是 loopback、Host 是 `.trycloudflare.com` 時，
  才信任 Tunnel 的 XFP：`http` 308 轉同主機 HTTPS，`https` 送出短期 HSTS。
  既有 Quick Tunnel 啟動流程已設定此旗標；本次未執行啟動／停止腳本。
- 本機 HTTP 不因訪客傳入 XFP 就啟用 HSTS。不可信或含多值的 XFP 不用來升級信任。
- 不存在的 `/assets/`、`/images/`、`/fonts/` 回 404，不回 SPA HTML；頁面 deep link 仍回 index。

## HTTPS、HSTS 與信任邊界

Docker 的 **8081 僅供可信 Tunnel agent 存取，不得對外公開映射**。
僅該埠且 XFP 精確為 `http` 時，308 轉至設定的 HTTPS 入口，保留路徑及 query；
僅該埠且 XFP 精確為 `https` 時送出 HSTS，包含 gateway／upstream 錯誤回應。
Port 80 不信任 XFP，因此健康檢查及本機 HTTP 不會誤轉或強制 HTTPS。
不以內部 `$scheme=http` 推定外部不是 HTTPS；更換代理或埠時須重新驗證信任邊界。
憑證仍由既有入口處理，不讀取或更換私鑰。

- `hstsMaxAge: 300`：本次初始政策；完成公開驗收後才評估延長。
- `hstsMaxAge: 0`：可信 HTTPS 回應明確送出 `max-age=0`，供回退清除瀏覽器記錄。
- `hstsMaxAge: null`：停止送出 HSTS，不會立即清除瀏覽器先前記住的政策。
- 不自動加入 `includeSubDomains` 或 `preload`，須另案盤點子網域與長期 HTTPS 維護能力。
- Cloudflare 若另外加入 HSTS，必須一併確認；origin 設定不能清除 edge 覆寫的政策。

## 觀察、啟用及回退

1. 保持 `mode: "report-only"`，修改來源後產生並檢查設定：

   ```powershell
   node scripts/security/generate-browser-headers.mjs
   node scripts/security/generate-browser-headers.mjs --check
   ```

2. 在隔離環境及公開入口操作首頁、登入／返回、圖片、付款、協作、臨時房間及執行事件。
   使用 DevTools CSP 訊息或 `securitypolicyviolation` 事件收集，不新增公開接收端點。
   分享紀錄僅保留 directive、disposition、blocked origin，移除完整路徑、query、OAuth state、房間 token 及帳號內容。
3. 分辨擴充套件與產品違規；按需求修正，不用 `*`／unsafe-eval 掩蓋問題。
4. 驗收完成才改 `mode: "enforce"` 並重新產生，完整政策會替換最小防嵌入政策。
5. 按實際部署選擇 Compose 檔，先對 gateway 執行 `nginx -t`，通過後才 reload。
   若未掛載設定目錄，須重建 gateway image；不需要更新資料庫或更換 Tunnel Token。
6. Vite 設定重新載入／前端重啟後重測，不為套用標頭重新申請 Tunnel 或重設資料庫。
7. CSP 相容性回退：改回 report-only、重新產生、驗證後 reload；保留防嵌入及 nosniff。
   HSTS 回退先送 `max-age=0` 並確認 edge 未覆寫，不只移除標頭。

## 驗收指令

```powershell
node --test scripts/security/browser-headers.test.mjs scripts/security/nginx-headers.test.mjs
node apps/web/test/browser/browser-security.browser.mjs
node scripts/security/check-public-headers.mjs https://overdrive.dpdns.org
```

亦提供 npm scripts：`security:headers:generate`、`security:headers:check`、`test:security:headers`、
`test:security:headers:browser`、`security:headers:public -- https://your-host`。
若 NVM 擋住 npm entrypoint，直接執行對應 Node 腳本，不變更 NVM 信任設定。

Nginx 測試需要 1.28 executable。Windows 可設定 `NGINX_PATH`，或使用
`.tmp/browser-security-tools/nginx-1.28.0/nginx.exe`；Linux 預設 `/usr/sbin/nginx`，
非標準 MIME 路徑可設 `NGINX_MIME_TYPES`。缺少 Nginx 時實體測試明確 skip，不算已驗證。
工具、暫存配置及日誌位於被忽略的 `.tmp/`，不提交二進位檔。
瀏覽器使用隔離 Chrome profile，`CHROME_PATH` 可指定路徑；先建置 `apps/web/dist`。
測試只綁 loopback，使用記憶體 HTTP／WS 替身，不啟動 Tunnel、不連使用者資料庫、不更動防火牆。

本輪隔離驗證：

- 16 項 Node／Nginx 測試：nginx -t、一般／靜態／deep link／預設 403、代理重新導向與錯誤、
  Nginx 實際產生的 413／502、MIME、可信轉址／HSTS、本機不信任 XFP、設定一致性，
  以及診斷去識別、配額與輪替、來源變動觀察、握手拒絕及異常關閉後的獨立連線。
- 真實 Chrome：Report-Only 觀察、enforce 阻擋腳本、外站 iframe 拒絕、nosniff、
  同源／data／blob 圖片、React 行內樣式、API 與四類 WS 路徑。
- 實際正式建置在 enforce 下，中英文首頁／登入與 lazy assets 無 CSP 違規，Google 按鈕可重新導向。
- 真實 Vite config 的回應／代理標頭正常，enforce 下實際 goToPayment 程式可 POST 到綠界 stage 目的地。
- Google／綠界回應由測試攔截，不送出真實登入、付款或秘密；不宣稱完成外部授權碼交換或真實交易。
- 本機無 Docker engine，未執行 Docker image build／Compose 重啟；以隔離 Windows Nginx 1.28 實測相同配置。

## 開發環境 WebSocket 回歸處理

Vite 透過一般 middleware 設定本機回應標頭，代理 HTTP 回應則在 `proxyRes` 事件統一處理，
不覆寫 Node `response.writeHead`，也不介入 WebSocket Upgrade、訊息傳輸或原有錯誤處理。
代理 Cookie 與狀態碼保持原樣，502 等 Vite 自行產生的錯誤仍由 middleware 補齊標頭。
完整 CSP 保持 Report-Only，防嵌入政策持續生效。HSTS 僅在既有可信 HTTPS 入口條件下加入。

Metadata 初始建立延至下一個計時器，讓開發模式的立即卸載可直接取消。
清理尚未完成握手的連線時，先停止傳遞訊息，待開啟後關閉；10 秒仍未結束則強制取消。
真正逾時仍可能出現原生取消警告，不能以隱藏所有錯誤來宣稱修復。
4401／4403 停止原訂閱的重試並重新確認登入狀態；暫時斷線維持退避重連，重新就緒後透過 REST 重取資料。

`node --test apps/web/test/metadata-lifecycle.test.mjs apps/web/test/s09-metadata.test.mjs`
涵蓋 8 項清理、逾時、登入失效、重連、重複通知及過期帳號檢查。
`npm run test:ws:metadata:browser` 以真實 Chrome 驗證 20 次立即卸載及握手中清理；
本次保留的舊版快照可重現原生警告，新版未出現提前取消警告。
快照只放在被忽略的 `.tmp/ws-regression-baseline/`，未提交；未保留時測試只驗證現行版本。

2026-12-26 UTC 的 30 分鐘隔離對照結果：無標頭、舊版及新版各 5 條 WebSocket，
持續 1,800,010 ms，15 條均無異常關閉；兩個穩定後端的 PID 保持一致，來源檔修改未觸發重啟。
對照包含 Metadata、正式白板、展示白板、執行事件及啟動探測五類路徑，使用記憶體替身，
未連 Cloudflare 或使用者資料庫。舊版在此場景也未出現閒置故障，不能把原先斷線歸因於安全標頭。

觀察曾發現主 API 與執行服務的內層程序同時替換，並在同一時段出現兩個上游埠的 ECONNREFUSED；
當時 Vite 與 Tunnel 程序沒有替換。觸發監看重載的原因尚無充分紀錄，不能據此認定為 CSP、工具查詢或防火牆造成。
Cloudflare 開發啟動改用穩定後端與有限診斷，操作方式見 [Quick Tunnel 指引](./QUICK_TUNNEL_WINDOWS.md#後端穩定模式與斷線紀錄)。

## 公開入口基準結果（2026-12-26 UTC）

對 `https://overdrive.dpdns.org` 發出三個不登入的唯讀 GET，TLS 憑證驗證通過；
不儲存 Cookie、回應內容或秘密。

| 檢查 | 修改尚未部署時的實測 |
| --- | --- |
| HTTP `/` | 200，未轉 HTTPS |
| HTTPS `/` | 200 |
| HTTPS `/api/__security_headers_probe__` | 404 |
| 首頁／404 的 Referrer-Policy | no-referrer |
| CSP／Report-Only／X-Frame-Options／nosniff | 均未提供 |
| 首頁／404 的 HSTS | 均未提供 |

**這是線上缺口的實測，不是修正後驗收通過。** 本次未 reload 正式 gateway、未變更 Cloudflare。
部署後須重跑公開檢查，確認 HTTP 308、HTTPS 正常／錯誤回應標頭及 HSTS，
並完成真實登入、付款和協作觀察，才能核銷正式入口驗收。
公開檢查對缺少標頭、HSTS、HTTP 升級或錯誤回應不符回傳非零狀態，不把失敗當成功。

參考：[Nginx headers](https://nginx.org/en/docs/http/ngx_http_headers_module.html)、
[CSP Report-Only](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy-Report-Only)、
[WebSocket connect-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src)、
[HSTS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security)。
