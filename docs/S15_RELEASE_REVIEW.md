# OVERDRIVE S15｜最終整合與交付驗收

日期：2026-12-17；狀態：程式修正及離線自動化驗收完成，正式環境驗收未完成。

## 範圍及限制

以使用者上傳的 `web_workflow(2).zip` 工作目錄與上一輪 S14 更新為基準。S15 是最後的整合驗收階段，不新增大型功能、不安排 S16。此次未對使用者的 Git 建立 commit、push、PR 或合併；未讀取或使用原始 `.env`、私密設定與 MySQL 憑證，未更動真實資料庫。保留 28 表 S14 契約、歷史 Migration、會員、團隊、專案、正式白板、留言及付款功能；不新增依賴或資料表。

## 實作修正

| 項目 | 修改與驗證 |
| --- | --- |
| 範例局部執行 | 前端傳送 `targetNodeId`，後端確認目標存在並傳給既有 Engine；Manual Trigger 局部測試只執行自身，目標下游不執行。新增 API 測試。 |
| Pin Data | 範例流程與單節點測試使用既有 Pin Data 驗證及引擎；HTTP Request 仍不允許，不放寬訪客能力。 |
| 執行歷史隔離 | Demo 的 Run 是同步回傳的記憶體結果，不讀取或恢復正式／舊本機執行歷史；保留當前頁面的歷史，重新載入不保證保留。傳入 AbortSignal，取消／切換頁面時不再接受過期前端結果。取消瀏覽器請求不代表伺服器已取消，伺服器仍受原本的 5 秒限制。 |
| 分享憑證 | Nginx 一般 access log 不記錄 query string 或 Referer；前端與 Nginx 設置 no-referrer。此措施並非所有代理、錯誤日誌或瀏覽器歷史的完整脫敏；網址仍是限期 bearer credential，請勿公開編輯網址。 |
| 舊表退場回歸防護 | 新測試掃描 API、Web、Worker、Collaboration 及 Shared 執行期原始碼，確認沒有直接引用指定七表；檢查 S14 新建 SQL 與 28 表、205 欄、44 個 FK。歷史 SQL／Migration 仍保留，不誤刪。 |
| 實際程序驗證 | 以既有測試專用 synthetic MySQL fixture 啟動真實 Main API、Execution API 程序，測試 410 退場路由、正式白板未登入 401、公開舊執行 410、範例建立／查詢與 WS 101、錯誤 Origin 403、正式 WS 401。這不是 MySQL 整合測試。 |

## 實際驗證結果

| 驗證 | 結果 |
| --- | --- |
| `node --experimental-strip-types --test apps/api/test/demoRooms.test.js apps/api/test/s15Release.test.js` | 7/7 通過。 |
| `node --experimental-strip-types --test apps/api/test/*.test.js apps/worker/test/*.test.js` | 388 項：375 通過，0 失敗，13 跳過。 |
| `node --experimental-strip-types --test apps/web/test/*.test.mjs packages/shared/test/*.test.js` | 175 通過，0 失敗。 |
| TypeScript app 型別檢查 | 通過。 |
| `node scripts/database/db.mjs check` | 通過，SQL 產生器／Migration checksum／ERD 一致性。 |
| Legacy Collaboration 獨立程序 | 開發模式、隔離 loopback 隨機埠，實際 HTTP 200；不等同正式 ACL gateway。 |
| Git diff whitespace | 使用 `core.whitespace=cr-at-eol` 保留 Windows 行尾；通過。 |
| Vite 正式 Build | 未通過：上傳的 node_modules 僅有 Windows Rolldown native binding；Linux 缺少 Linux/WASM binding，且環境 DNS 無法解析 npm registry。未變更 lockfile。 |
| 真實 MySQL 8.4 | 本環境沒有 MySQL Server 或 Docker，未執行。 |
| 實際整個 Web UI、四服務整合與正式部署 | 因 Build 及 MySQL 阻擋，未完成；不得視為已通過。 |

合計 563 項自動化測試：550 通過、0 失敗、13 跳過。與上一輪 S14 相比新增 4 項測試。跳過的歷史測試包含 S2 匿名 Session、舊白板持久化與遷移、留言、S13 DB 指令、付款、S08、S10.14／15、S11、S10 Metadata、S14 隔離 ACL。不同歷史測試所需 schema 不同，不可為追求全部通過而在 S14 正式資料庫啟用舊表。現行 S14 正式 ACL、付款、留言、資料持久化仍要以隔離 S14 MySQL 實際驗收。

## Windows 本機最後驗收（不 Push）

先在原本專案目錄套用一份適用的 Patch。確認目前分支、`git status`，不要切換到 main 或重設工作目錄。已套 S14 用 S15-only；未套 S14 用 S14-S15-combined。先 `git -c core.whitespace=cr-at-eol apply --check`，有錯誤立即停止，不強制套用。

在原本 Windows Node/npm 環境執行：

```powershell
npm run check
npm run build
node --experimental-strip-types --test apps/api/test/*.test.js apps/worker/test/*.test.js
node --experimental-strip-types --test apps/web/test/*.test.mjs packages/shared/test/*.test.js
git -c core.whitespace=cr-at-eol diff --check
```

使用專用全新隔離 MySQL 8.4 instance、不同於 3306 的獨立 loopback port（必須先核對不是現有專案 DB），只使用 S14 全新初始化 SQL。不要執行既有資料庫升級或刪表。啟動現行四服務，使用真實 S14 DB 確認 health、建立正式白板、權限、Yjs 快照、留言、收藏、付款等。依 `apps/api/test/s14Database.mysql.test.js` 的環境變數條件執行該整合測試；不要在真實專案 DB 打開歷史測試旗標。實際瀏覽器至少兩個獨立 profile：

- `/demo`：初始化、建房、編輯／檢視網址、同步、重連、失效、IndexedDB 回復、匯入／匯出、Pin Data、Manual Trigger 局部測試、禁用 HTTP Request、正式會員入口、選單／工具列。
- 正式會員：登入／登出、個人／團隊／專案白板建立、改名、刪除、歸屬、分享、owner/editor/viewer/outsider 權限、重新整理、留言、收藏、訂單／付款測試模式、工作流程與資料檢視。
- 正式部署配置：Nginx 1.28（與 Dockerfile 相同）實際檢查 `/backend`、`/collab`、`/demo-collab`、Execution 路由和分享憑證日誌；未獲同意不部署公開環境。

**最終退出條件**：上述必要的 S14/S15 驗收全部完成，沒有未解決的重大錯誤。屆時可結束開發；不需要 S16，不自動 commit、push、PR、merge 或部署。若有環境阻擋，紀錄實際結果，不以跳過代替通過。

## 2026-12-17 Windows 原工作目錄接續驗收

- 修正 `s15Release.test.js` 的 Windows Node `--import` 路徑：改傳 `file://` URL；原先以 `C:` 路徑啟動會得到 `ERR_UNSUPPORTED_ESM_URL_SCHEME`。修正後該檔 3/3 通過，包含 Main/Execution 真實子程序與未登入 ACL。
- `npm run check`、`npm run build`、`node scripts/database/db.mjs check`、`git -c core.whitespace=cr-at-eol diff --check` 通過。正式 Vite Build 有 bundle size 警告，無錯誤。
- API/Worker 完整套件 388 項：375 通過、0 失敗、13 跳過；Web/Shared 175 項：175 通過、0 失敗、0 跳過。合計 563 項：550 通過、0 失敗、13 跳過。
- 隔離 Docker MySQL 8.4（僅 loopback `43944`，無資料卷）的 `s14Database.mysql.test.js`：1/1 通過，驗證 S14 schema、`access_mode` 及正式會員 ACL；未對使用者既有資料庫執行 SQL。
- 四服務開發埠健康檢查：Main API `43945/healthz` 200、Execution API `43946/health` 200、Web `43947/demo` 200、獨立 Collaboration `43948/` 200。Main/Execution 回報 `V4.2-S14`、database up。這些程序最初於 S15 Patch 前啟動，健康檢查不能代表更新後的完整四服務整合。
- 實際瀏覽器 `/demo` 建立臨時房間、編輯者 WebSocket 連線、IndexedDB 備份狀態、畫布及工具列可見；Console 無 error/warn。建立時短暫顯示「連線中」，隨後恢復可操作。另一個獨立瀏覽器的檢視者分享網址、完整互動回歸及正式會員 UI 尚未驗收。
- S15 仍**不符合部署條件**：需以更新後程序重跑四服務完整操作、獨立檢視者瀏覽器與正式會員端到端流程、正式 Nginx 容器配置驗證。13 項跳過的歷史測試不計入通過。S15 為最後階段，不安排 S16。

## 更新後服務與隔離環境追加驗收

| 項目 | 實際結果 |
| --- | --- |
| 四服務更新後啟動 | 使用新埠 `44945` Main、`44946` Execution、`44947` Web、`44948` 獨立 Collaboration；四個 HTTP 健康檢查均 200，Main/Execution 使用隔離 MySQL `43944`。Main `POST /api/demo/rooms` 回傳 201。 |
| Web 代理與瀏覽器 | 首次以新埠啟動 Web 時，未設定 Vite 的 `OVERDRIVE_MAIN_API_PROXY_TARGET`，WS 錯轉預設 8787，頁面顯示連線錯誤；依既有啟動設定補齊 Main/Execution proxy target 並重啟後，瀏覽器建房、編輯者 WS「即時連線」、IndexedDB 備份狀態及工具列均正常，Console 無 error/warn。此為驗收啟動設定問題，未修改產品程式。 |
| 範例執行權限 | 實際瀏覽器執行含 HTTP Request 的預設流程，顯示安全限制提示「範例執行僅支援 12 個以內的安全節點，不包含 HTTP Request。」 |
| 正式路由與舊入口 | 更新後實際服務：未登入 `GET /api/boards/test/access` 為 401，舊公開 `POST /api/public/runs` 與匿名 `POST /api/auth/anonymous-session` 均為 410。 |
| Nginx 1.28 | 在一次性 `nginx:1.28-alpine` 容器掛載現行 `default.conf` 執行 `nginx -t`，語法與載入成功。尚未完成容器網路中的 `/backend`、`/collab`、`/demo-collab` 實際代理與 WebSocket upgrade 驗收。 |
| S14 schema | 隔離 MySQL `information_schema` 實查 28 表、205 欄、44 個不同外鍵約束；七張指定舊表查詢結果為空。外鍵欄位展開後為 47 列，與 44 個約束並不矛盾。`db.mjs check` 已核對 SQL/ERD/contract。 |

13 項常態跳過的測試中，S14 當代 ACL 測試已用 `S14_MYSQL_TEST=1` 在隔離容器單獨執行並通過。其他 12 項針對 S2 匿名資料表、舊版 Schema 建立與遷移、歷史 ACL/匯入/付款/留言等不同版本的破壞性資料庫情境；不能直接對已初始化的 S14 容器開啟。它們仍是未執行，不能算通過。

**交付判定：尚不符合正式交付條件。** 獨立編輯者／檢視者瀏覽器同步、正式會員註冊登入及白板／團隊／專案／分享端到端操作、其他組員功能實際回歸，以及 Nginx 代理實際網路驗證仍未完成。本次未 Commit、Push、建立 PR、合併主線或操作正式資料庫；S15 仍是最後階段，不安排 S16。

## 最終文件清理與重跑（2026-12-17）

移除未追蹤的 `OVERDRIVE_完整技術規格與操作手冊.md`、`PROGRESS.md`。刪除前以精確檔名搜尋程式、測試、腳本與文件，沒有引用或執行期依賴；`docs/DEVELOPMENT_PROGRESS.md` 是不同文件，已保留。此輪修改清單：上述兩份文件移除，以及 `docs/S14_IMPLEMENTATION_REVIEW.md`、`docs/S15_RELEASE_REVIEW.md` 更新；既有 S14/S15 程式成果保留。前一輪程式修正為 `apps/api/test/s15Release.test.js` 的 Windows `--import` URL。

最終有效重跑：API/Worker 388 項＝375 通過、0 失敗、13 跳過；Web/Shared 175 項全通過；隔離 MySQL 8.4 的 S14 ACL 測試 1/1 通過；`npm run check`、`npm run build` 均通過。Build 僅有大型 bundle 與套件 directive 警告。ERD/SQL/契約檢查通過，隔離資料庫實查 28 表、205 欄、44 個不同外鍵約束；七張退場表為零。

### 12 項歷史 MySQL 跳過測試逐項判定

| 歷史測試 | S14 新庫適用性 |
| --- | --- |
| S2 匿名 Session | 不適用；依賴已退場的 `anonymous_sessions`，僅作歷史版本測試。 |
| 舊白板 Schema 初始化／Migration／Yjs 持久化 | 混合歷史資料庫升級與舊 schema；不直接適用 S14 全新庫，Yjs 當代行為另由現行測試覆蓋。 |
| 留言 WebSocket + 歷史 MySQL | 使用舊版初始化情境；留言當代功能仍需 S14 正式端到端驗收。 |
| 留言資料存取 + 004／付款 schema | 歷史組合 schema；不直接對 S14 庫開啟，當代留言 DB 驗收仍缺。 |
| S13 資料庫指令、過期／不相容計畫 | 歷史版本操作；新庫由 S14 SQL、契約及隔離 DB 測試驗證。 |
| 金流交易／唯一索引／併發通知 | 功能仍適用，但測試採專用舊版資料庫前置條件；S14 金流真實 DB 回歸仍缺。 |
| S08 全新初始化／S04 採用／遷移 | 歷史遷移情境；不適用 S14 全新庫。 |
| S10.14 匯入、原資料與 ACL | 歷史資料匯入情境；使用者已指定不恢復舊版遷移。 |
| S10.15 組織／內部規則／ACL 匯入 | 同上。 |
| S10.15 `access_mode` 投影 | 歷史匯入投影不適用；S14 `boards.access_mode` 當代 ACL 已在隔離 DB 測試。 |
| S11 模式切換／分享／移動／稽核／回滾鏡像 | 歷史版本整合；當代分享、移動與稽核仍需端到端驗收。 |
| S10 Event Outbox／交易順序／回滾 | 功能仍適用，但該測試建立專用歷史 DB；S14 新庫上的 Outbox 實際回歸仍缺。 |

上述 12 項**沒有執行**，保留測試原文及跳過狀態；沒有刪測試、補舊表或把跳過改列為通過。獨立檢視者瀏覽器的帶權限分享網址操作未完成，現有 WebSocket 自動化測試涵蓋雙編輯者、檢視者拒寫及重連，但不等同獨立瀏覽器驗收。正式會員及其他組員的全站實際操作、Nginx 反向代理與 WebSocket Upgrade 實測仍缺；Nginx 是正式部署路徑，因此不能以 `nginx -t` 代替部署驗收。**正式交付條件仍未達成。**

## 三項剩餘驗收的實際操作補充

- 使用全新、無資料卷的隔離 MySQL 8.4 與本機測試帳號，瀏覽器實際完成註冊、登出、重新登入；建立正式白板並新增 Trigger 節點，狀態顯示「MySQL 已確認儲存 · Workflow R2」，重新整理後節點及修訂版仍在，正式 WebSocket 顯示即時連線；開啟正式分享視窗；建立團隊與專案，清單顯示 1 個專案。這些操作未接觸正式資料庫。未驗收白板改名／刪除／移動、雙會員邀請與 ACL、正式多人同步、留言／收藏／流程執行、金流及其他組員所有功能，不能概括為正式會員全流程通過。
- Nginx 1.28 在一次性 Docker 測試網路載入未修改的 `infra/nginx/default.conf`，透過同名 `api`、`execution` 轉接容器連到隔離測試服務。實際 HTTP：`/backend/healthz` 200、`/demo` 200、舊公開執行路由 410。實際 WebSocket：範例編輯者及檢視者各回 101 Upgrade，未登入正式房間回 401。首次未建立 Docker DNS 與轉接埠時為 502；補齊測試網路後通過，產品 Nginx/Docker 設定未改動。這驗證代理規則與 Upgrade，不等同完整正式 Compose 部署。
- 獨立瀏覽器環境的兩位編輯者及檢視者畫布操作仍未完成。現有真實 y-websocket 自動化測試已涵蓋雙編輯者、檢視者拒寫、重連與範例／正式隔離；本次另透過 Nginx 完成兩種範例角色的 101 握手。瀏覽器自動化工具對第二個含檢視者 bearer token 的網址開啟給出政策阻擋，不能改用其他介面規避；需要使用者自行在獨立瀏覽器環境操作該網址，或等待可授權的測試工具流程。未觀察到的節點新增、移動、修改、刪除雙視窗同步不可記為通過。

本輪未發現需要修改產品程式的錯誤；註冊初次連線失敗是測試 Web 服務未設定 `VITE_API_BASE_URL=/backend`，以既有正式配置重啟後註冊成功。**S15 本機主要流程已有實測成果，但雙瀏覽器及正式會員完整回歸仍未達結案條件。**

## 最新主線移植補充驗收

本文件原有紀錄屬來源分支快照；最新移植結果以 [S14 實作驗收文件](S14_IMPLEMENTATION_REVIEW.md#移植至最新主線的本輪驗收) 為準。主線白板預覽與 S14 範例房間已合併，資料庫結構、核心自動化、Production Build 與獨立 Chrome 範例協作冒煙測試通過。S13 歷史整合測試仍有 1 項失敗，正式會員與其他組員功能尚未在本輪完整人工驗收，因此不宣稱 S15 或正式部署驗收完成。

## 2026-12-18 隔離 Compose 追加驗收與歷史退場門檻

乾淨副本的完整 Compose 五容器（Web Gateway、Main API、Execution API、Collaboration Server、MySQL 8.4）健康。三個獨立 Chrome Context 透過 Nginx 完成範例房間雙編輯者、檢視者、節點位置同步、重新整理與 WebSocket 連線；兩個正式測試會員完成註冊、白板建立及隔離、收藏、團隊／專案建立、白板改名／刪除、登出與重新登入。隔離資料庫實查 28 表、205 欄、44 外鍵、七張舊表不存在。可重跑腳本見 `apps/web/test/browser/s14-deployment.browser.mjs`；最後一次執行通過。

正式分享的受邀者尚未驗證 Email，接受邀請得到 403，符合現行規則；不能將這次操作列為受邀檢視者或編輯者驗收通過。正式白板雙帳號協作、留言、工作流程執行、金流、其他組員功能及長時間連線的端到端驗收仍缺。S13 舊庫整合測試的 `Metadata sequencer unavailable` 屬使用者已決定退場的舊版執行相容性，不能列為 S14 當代功能測試通過，也不以刪除當代測試掩蓋。

使用者要求先完成 S14 正式必要驗收，再精簡 MySQL 歷史檔。本輪只盤點依賴，沒有刪除 S04–S13 Schema Contract、S13 SQL、Migration、Legacy、Candidates、Development、Diagnostics 或歷史測試。**目前不符合完整正式交付條件；歷史檔案精簡階段尚未開始。**

隔離測試後又發現 Seed 白板 ID 不符正式 API 格式且缺少模組資料，已修正 `seeds/seed.js` 與操作手冊。重複匯入及重建通過；四個獨立 Chrome Context 驗證正式團隊白板 editor／viewer／跨團隊 ACL、節點新增與移動即時同步、MySQL 確認儲存、重新整理後恢復；私人專案加受限白板規則的拒絕行為，以及三節點個人白板經 Nginx／Execution API 發起流程亦通過。測試腳本為 `apps/web/test/browser/s14-seed-acl.browser.mjs`，最後一次 exit 0。完整結果與限制見 [S14 實作驗收文件](S14_IMPLEMENTATION_REVIEW.md#seed-可操作性修正及正式-acl-補驗)。正式 Email 驗證／邀請接受、其他組員所有功能及付款等端到端驗收仍未完成，故交付判定不變。

其後修正 Seed 直接插入留言造成的 Yjs／MySQL 不一致：五張 Seed 白板改由現有初始快照函式建立 Yjs 快照與留言投影收據，初始 `comments` 為 0。瀏覽器新增留言、重新整理及隔離 MySQL 投影筆數增加均確認通過。`npm.cmd run check`、`npm.cmd run build` 在 Seed 程式修正後通過；Build 僅有既有警告。本次仍未完成正式 Email 驗證邀請流程、付款及其他組員功能的完整端到端驗收，故歷史檔案退場門檻未達成。

## 2026-12-18 接續結案驗收狀態

上文為各階段當時紀錄。最新 S14 隔離環境已完成正式白板 95 秒閒置、Main API 停止後 WS 實際斷線及恢復、範例房間短效期過期、正式檢視者唯讀瀏覽器測試。歷史檔案整理也已執行，`mysql/` 從 43 個檔案精簡至 27 個；已發布 Migration SQL 與原 SHA-256 保留。完整前後目錄、修正內容與測試數字見 [S14 實作驗收](S14_IMPLEMENTATION_REVIEW.md#s14-剩餘驗收與歷史檔案退場2026-12-18)。

最終 API／Worker：343 項中 340 通過、0 失敗、3 跳過；3 個跳過項均為需獨立 MySQL 環境的 S14 ACL、假 Stage 金流、Audit Log／Event Outbox，已各在隔離環境單獨執行 1 項通過。Web／Shared：178 通過；一次性隔離 MySQL 8.4 的白板鎖定瀏覽器測試 3 通過；範例房間 API／WS 5 通過。TypeScript、Schema Contract／ERD／Migration SHA-256、Production Build 均通過。隔離資料庫仍為 28 表、205 欄、44 外鍵，七張退場表不存在。真實外部 Email 驗證後接受邀請與真實第三方金流端到端操作均未執行、不列為通過；依本次結案範圍決定，兩者不納入本次驗收，也不阻擋本次 Git 提交與 PR。既有 Email、金流功能及自動化測試保留。上文「待人工驗收」和當時的交付判定保留為歷史紀錄，沒有改寫原始測試事實。S15 仍是最後開發階段，不新增 S16。沒有 Commit、Push、PR 或正式資料庫操作。

## PR #127 主線整合補充

現行 S14 全新庫納入主線密碼重設資料表後為 **29 表／211 欄／45 外鍵**；前述 28 表數字及測試結果是整合前的歷史驗收紀錄。主線新密碼重設功能、白板工具及專案頁面變更已保留；合併後的資料庫契約檢查、API／Worker、Web／Shared、Production Build 與全新隔離 MySQL 白板測試均通過。
