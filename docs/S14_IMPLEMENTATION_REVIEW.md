# S14 架構盤點與驗收紀錄

狀態：開發中。此文件記錄實際程式基準與待驗證事項；不得把候選契約當成已部署版本。

## 基準

- 起點：`ef10bc4`，本機 `feature/s14-guest-retirement`。遠端 `main` 的 `6d234df` 已合併相同內容，未合併或推送 S14 變更。
- S13 契約：35 張表、243 欄、51 個外鍵。指定七張表退場、在 `boards` 增加一個 `access_mode` 欄後，候選契約為 28 張表、205 欄、44 個外鍵。
- 修改前 `npm run check`、`npm run build` 通過。針對 API 與 Web 的單檔測試通過；多檔共用程序執行有一項受測試狀態污染影響，單獨重跑通過。
- 已於無資料卷的隔離 MySQL 8.4 容器驗證 S14 初始化、重跑、28 表結構及主 API 啟動；既有資料庫未執行任何 SQL。
- `npm run check`、`npm run build` 通過。舊 S08 分享測試有兩項仍以已退場 SQL／匿名 ACL 為預期，需要改成 S14 行為驗收；另一項受此環境的子行程 EPERM 影響。

## 七張表依賴

| 表 | 執行期用途 | S14 解除方向 |
| --- | --- | --- |
| `anonymous_sessions` | 匿名開發 Session、個人白板訪客 ACL、匿名協作身分 | 正式白板只接受帳號 Session；範例房間使用記憶體憑證。 |
| `board_guest_invites` | 個人白板訪客邀請、撤銷及查核 | 正式邀請使用 `board_invitations`。 |
| `board_guest_grants` | 個人白板匿名訪客授權 | 正式白板授權使用 `board_members`。 |
| `board_access_settings` | 團隊 ACL、分享設定、白板移動、稽核快照與匯入 | 使用 `boards.access_mode`，保留原 `NULL`／預設語意與既有角色判斷。 |
| `board_allowed_members` | S08 舊資料遷移讀取 | 全新 S14 初始化不建立；正式規則使用 `board_member_rules`。 |
| `board_member_permissions` | S08 舊資料遷移讀取 | 同上。 |
| `board_team_guest_invitations` | S08 舊資料遷移讀取 | 正式邀請使用 `board_invitations`。 |

歷史 Migration 與其校驗碼不可改寫；上述遷移讀取程式只保留於歷史維護範圍，不可成為 S14 執行期依賴。

## 網站入口與身分

| 路由 | 現況 | S14 方向 |
| --- | --- | --- |
| `/` | 公開首頁，原先引導登入 | 增加直接體驗入口。 |
| `/login`、`/register` | 公開帳號頁 | 保留。 |
| `/dashboard`、`/workflows`、`/workflows/:id` | 正式工作區，需有效會員 | 保留正式 ACL；不得把範例房間混入正式清單。 |
| `/teams`、`/teams/:id/projects`、`/projects/:id/*` | 團隊與專案管理 | 保留正式會員、團隊及專案權限。 |
| `/settings`、`/profile`、`/orders`、`/orders/:id`、`/payment-test` | 帳號、訂單與測試付款 | 保留原身分與環境限制。 |
| `/demo` | S14 新增的本機範例入口 | 與正式白板分離；多人房間與執行能力待完成後驗收。 |

正式白板編輯工具與工作區導覽是不同元件。範例模式應保留畫布工具，隱藏或引導登入才能使用的正式白板分享、團隊、專案與付款操作。

## 尚待完成與驗證

- 舊匿名開發模組與歷史匯入仍含舊表名稱，須完成執行期入口移除及歷史維護邊界檢查。不得在 S14 上啟用舊匿名開發模式。
- 記憶體範例房間、編輯者與檢視者憑證、WebSocket/Yjs 同步、有效期限、資源上限、重連與本機備份規則。
- 全站選單、對話框及 API 操作盤點；六種正常流程與錯誤流程的實際瀏覽器驗收。
- 隔離 MySQL 8.4 初始化和資料庫整合測試；不得使用現有資料庫執行破壞性 SQL。

## 2026-12-17 接續修正（上傳工作目錄快照）

- 本次以使用者上傳的 `web_workflow(2).zip` 內目前未提交的工作目錄為基準；不使用其 Git 設定、環境變數、資料庫備份或私密金鑰，不修改真實資料庫或遠端 Git。下列是額外的接續修改，不代表整個 S14 已驗收。
- 範例房間查詢：有效憑證的同源 GET 即使沒有 Origin 仍可查詢；跨站來源、無效憑證與無 Origin 的寫入拒絕。新增速率限制併發檢查、計數器清理與上限、Yjs 更新／圖形檢查，禁止檢視者寫入。
- Yjs：修正 y-websocket 自動轉送他人在線狀態時被錯誤斷線；只接受每個連線自身的 presence，使用匿名訪客名稱，不轉送正式帳號頭像。協作群組與增量差異同步，過期／拒絕更新停止重連。房間以伺服器記憶體為準；重啟後不能恢復原網址。
- 範例 UI：返回本機範例不殘留舊房間；正確顯示檢視者複製連結。匯入／另存／房間備份復原使用公開路由 `/demo/drafts/:draftId` 的獨立 IndexedDB 副本，不覆蓋原本範例，也不跳至會員工作區。範例房間暫不提供留言入口（不影響正式白板留言）。房間拒絕或到期後可下載畫面 JSON 備份。實際瀏覽器操作尚待驗收。
- 部署設定：Nginx 新增 `/demo-collab/` WebSocket 轉送，正式 `/collab/` 保持原樣；仍需隔離環境實際驗證。
- 此輪不新增 MySQL 表，不修改任何 Schema／SQL／Migration、正式 ACL 或付費功能。

### 本次獨立測試

| 命令／檢查 | 實際結果 |
| --- | --- |
| `node --test apps/api/test/demoRooms.test.js` | 3 通過（原測試 1 + 新增 2）；包含真實 y-websocket 雙編輯者、檢視者、重連、隔離、併發限制 |
| `node --experimental-strip-types --test apps/api/test/*.test.js apps/worker/test/*.test.js` | 384 項：371 通過、0 失敗、13 跳過 |
| `node --experimental-strip-types --test apps/web/test/*.test.mjs packages/shared/test/*.test.js` | 175 通過、0 失敗、0 跳過 |
| `node scripts/database/db.mjs check` | 通過（契約與 SQL 一致性檢查） |
| `node node_modules/typescript/bin/tsc --noEmit -p apps/web/tsconfig.app.json` | 通過 |
| Vite build | 環境阻擋：上傳的 node_modules 僅有 Windows Rolldown 原生套件，本次執行環境為 Linux，缺少 Linux binding。未宣稱 Build 通過。 |

### 仍需在原開發環境驗收

- 使用原本的 Windows Node/npm 環境重跑 `npm run check`、`npm run build` 及完整測試；依原專案規格啟動四個服務、驗證 MySQL 8.4（僅全新隔離 DB）。
- 使用兩個獨立瀏覽器環境驗證 `/demo` 建房、分享編輯／檢視、多人修改、斷線／重連、到期／重啟、匯入匯出、IndexedDB 復原、工具列與會員入口；驗證正式白板、權限、會員／團隊／專案、留言、收藏、付款等原功能沒有受影響。
- 13 項跳過的整合測試不得視為通過。七張舊表的完整執行期相依與所有正式路由仍應逐項確認，歷史維護用途不得誤刪。
- 不應直接部署或執行刪表。現階段尚未滿足完整 S14 部署驗收條件。

## S15 最終整合接續

已完成範例局部執行、Pin Data、執行歷史隔離與分享憑證存取日誌改善，並新增七表退場及 Main/Execution 實際程序回歸測試。最新結果為 550 通過、0 失敗、13 跳過。完整 Build、真實 MySQL 8.4 及全站瀏覽器驗收仍未完成。詳見 [S15_RELEASE_REVIEW.md](S15_RELEASE_REVIEW.md)。S15 為最後階段，不安排 S16；不自動提交或推送。

### Windows 原工作目錄補充（2026-12-17）

此前「Build、真實 MySQL 未完成」是上傳快照的 Linux 環境結果；目前原 Windows 工作目錄已完成正式 Vite Build，以及無資料卷隔離 MySQL 8.4 的 S14 ACL 測試，均通過。`s15Release.test.js` 修正 Windows `--import` 路徑後，完整 API/Worker 388 項為 375 通過、0 失敗、13 跳過；Web/Shared 175 項全通過。瀏覽器已確認 `/demo` 建房與編輯者即時連線。獨立檢視者瀏覽器、正式會員全流程和更新後四服務完整回歸仍未驗收，因此 S14/S15 不得標記為完成或可部署；詳細結果見 S15 驗收文件。

更新後四服務已在新隔離埠啟動且健康檢查通過；瀏覽器建房與編輯者 WS 即時連線通過。Nginx 1.28 的 `nginx -t` 通過。隔離 MySQL 實查 28 表、205 欄、44 個外鍵約束，七張退場表均不存在。正式會員全流程與獨立檢視者端、Nginx 實際代理仍未驗收，因此上述狀態判定不變。

最終文件清理僅移除根目錄兩份未追蹤文件 `OVERDRIVE_完整技術規格與操作手冊.md`、`PROGRESS.md`，精確檔名依賴搜尋為零；本 S14 驗收文件與 S15 驗收文件均保留。最終重跑 API/Worker 375 通過、0 失敗、13 跳過，Web/Shared 175 通過，隔離 S14 MySQL 1 通過，TypeScript 與 Production Build 通過。剩餘 12 項歷史 MySQL 測試適用性及未完成的瀏覽器／會員／代理驗收詳見 S15 文件；S14/S15 仍不符合正式交付條件。

後續以全新隔離 S14 MySQL 實際瀏覽器驗證註冊、登出、重新登入、正式白板建立與節點保存／重新載入、團隊及專案建立；Nginx 實際 `/backend` HTTP 代理及範例／正式 WS Upgrade 也已驗證。兩個獨立瀏覽器的範例畫布協作、完整正式會員 ACL／分享／金流等仍未驗收，不能將此輪補充視為全面結案。詳見 S15 文件的三項補充驗收。

## 移植至最新主線的本輪驗收

本輪在 `feature/guest-retirement-demo-collaboration` 上保留主線白板預覽與第一階段文件、secrets 整理成果，移植 S14 執行期、28 表 Contract、正式 SQL、範例房間及必要測試。沒有建立 Commit、Push 或操作正式資料庫。歷史開發進度、S04–S12 驗收與 ADR 文件未移植；S14/S15 驗收文件保留。

修正合併時的前端寫入防護、範例房間另存本機路由、已登入會員另存正式白板入口，以及 Compose 初始化 SQL 的測試路徑。`npm run db:check`、`npm run check`、Production Build 通過；API/Worker 390 項中 377 通過、0 失敗、13 跳過，Web/Packages 178 通過、0 失敗。隔離 MySQL 8.4 的 S14 結構／ACL 測試 1 通過，含 28 表及七張退場表不存在的檢查；S15 七表執行期引用與 Main/Execution 隔離測試通過。三個獨立 Chrome Context 已驗證兩位編輯者開啟同房間、節點移動同步至另一位編輯者與檢視者、檢視者無儲存入口、重新整理後重連；API WebSocket 測試另驗證檢視者更新被拒。

可選的 S13 歷史整合測試在隔離 MySQL 8.4 上執行，SQL parser 1 通過、完整整合 1 失敗：現行 S14 `metadataJournal` 以 `V4.2-S14` Ledger 鎖定序列，S13 舊庫沒有該列，回報 `Metadata sequencer unavailable`。這項舊庫執行期相容性不屬於 S14 全新庫交付範圍，測試保留並明列失敗，不宣稱通過。正式會員完整人工流程、其他組員金流端到端及長時間多人協作仍待驗收，現階段不標示為可正式部署。

## 2026-12-18 隔離 Compose 與實際瀏覽器驗收

在獨立乾淨副本 `_s14_full_audit` 啟動 MySQL 8.4、Main API、Execution API、Collaboration Server、Nginx Gateway；五個容器健康，原工作目錄的憑證與資料卷沒有複製。透過 Gateway 的 `http://127.0.0.1:43956`，新增 `apps/web/test/browser/s14-deployment.browser.mjs`，使用獨立 Chrome Context 實測：兩個測試會員註冊、登入、白板建立、未分享白板隔離、收藏／取消收藏、團隊及專案建立、重新整理後資料保留、白板重新命名／刪除、登出／重新登入。範例房間由三個獨立 Context 以兩位編輯者及一位檢視者連入；節點位置同步、檢視者無儲存入口、重新整理後重連、經 Nginx 的 `/demo-collab/` WebSocket 連線均通過。瀏覽器沒有未捕捉的頁面錯誤。測試腳本最後一次執行 exit 0。

正式白板分享邀請可建立；受邀帳號為一般新註冊、尚未完成 Email 所有權驗證的會員。接受邀請的 HTTP 回應為 **403**，符合現行授權政策；先前僅看到邀請項目即推定分享成功是不正確的，本輪已改為斷言 403。尚未以完成驗證的兩個帳號測試正式分享後的 viewer/editor ACL、多人 Yjs 同步與長時間重連。測試帳號未接入真實 Google 或 SMTP，不以偽造驗證狀態代替正式驗證流程。

隔離 MySQL `information_schema` 實查 **28 張表、205 欄、44 個外鍵約束、七張舊表為 0**。現行自動化基準維持 API／Worker 377 通過、0 失敗、13 跳過，Web／Packages 178 通過；資料庫一致性檢查、TypeScript 與 Production Build 已於移植輪通過。本輪只新增瀏覽器測試及更新驗收紀錄，未改動產品程式，因此不將先前已通過的完整測試重複列為本輪執行。正式白板雙人協作、留言、執行、付款與其他組員所有既有功能的完整實際操作仍未完成；**S14 完整驗收尚未結束**。

使用者指定先完成 S14 必要驗收再精簡 MySQL 歷史檔。本輪盤點到 `mysql/internal/schema/s04–s09`、`s13-board-contract.json`、S13 SQL、歷史 Migration、`legacy`、`candidates`、`development`、`diagnostics` 及歷史專用測試仍存在。`schemaContract.js`、SQL 產生器、Migration Manifest 與歷史測試仍引用其中多項。已發布 Migration 必須保留內容、校驗碼與可追溯性，其他組員的手寫 SQL 必須保留。因正式 S14 驗收未齊，本輪**沒有移動或刪除任何歷史檔案，也沒有改寫 Manifest**；待現行功能驗收完成後，再解除歷史執行依賴並建立可驗證封存。

### Seed 可操作性修正及正式 ACL 補驗

隔離庫匯入既有 Seed 後發現兩項假資料缺陷：`s14-seed-*` 白板 ID 遭正式 API 的 `isBoardId` 拒絕（HTTP 400）；改成有效 ID 後，原 Seed 又缺少 canvas／workflow 模組，前端因回應沒有 `moduleRevisions` 而拒絕載入。已修正 `seeds/seed.js`：使用固定且有效的 `board-*` ID，以現有 `splitReactFlowBoardGraph` 建立五張白板的模組資料，個人流程的三個節點補上畫布位置；手冊同步更正 ID 及各表筆數。Seed `seed → check`、重複 `seed`、`reset → seed → check` 在同一隔離 MySQL 上通過；每次均維持 28 表、44 外鍵、五個 Seed 帳號與五張 Seed 白板。未改資料庫 Schema 或正式服務邏輯。

新增 `apps/web/test/browser/s14-seed-acl.browser.mjs`，以四個獨立 Chrome Context 登入 Seed 帳號。團隊白板：Alice 與 Bob 可編輯，Carol 顯示唯讀、Dave 跨團隊遭拒；Alice 新增與移動節點後，Bob、Carol 皆看到更新，MySQL 確認儲存，Bob 重新整理後節點仍在。私人專案加受限白板模式：Alice 可讀，Bob 雖是專案成員仍遭白板規則拒絕，Carol、Dave 亦遭拒。Alice 個人白板的三節點圖可在正式編輯器載入，透過 Nginx 到 Execution API 送出流程執行請求並獲成功 HTTP 回應。最後一次測試 exit 0；這證明 Seed 權限與流程的主要操作，但不取代 Email 驗證後的正式分享邀請、長時間協作、留言與付款端到端驗收。

修正 Seed 後重新執行 `npm.cmd run check` 與 `npm.cmd run build`，均 exit 0；Build 有既有大型 bundle 與套件 directive 警告。Seed 重建後正式瀏覽器測試曾有一次檢視者節點位置等待逾時，重跑通過；測試改為比較檢視者自己的初始位置，避免拿另一個瀏覽器的初始樣式作基準。未把逾時那次記為通過。

留言補驗發現原 Seed 直接插入 `comments` 會讓資料表有紀錄但編輯器顯示「這張白板尚無留言」，因留言真實來源為 Yjs，直接 SQL 不會產生對應狀態。已停止 Seed 直接插入留言，改用既有 `initialYjsSnapshot` 建立五張白板的初始快照、模組與投影收據，修正手冊的資料筆數。隔離庫 `reset → seed → check` 通過：Seed 增加五個 `board_yjs_snapshots`、五個 `board_comment_projection_state`，`comments` 初始為 0。瀏覽器以 Alice 在個人白板新增留言、重新整理後仍顯示；隔離 MySQL 唯讀查詢確認 `comments` 總數由 0 增至 1，快照與投影收據各維持 21（包含先前瀏覽器測試資料）。最後一次正式協作／留言／Execution 瀏覽器腳本 exit 0；腳本改用可重複新增的 Set 節點與每次不同的留言文字，避免重跑時觸發「每個 Workflow 最多只能有一個 Manual Trigger」。

## S14 剩餘驗收與歷史檔案退場（2026-12-18）

此節記錄後續實測結果；前文「尚未精簡」是當時狀態，不代表目前仍保留舊檔。全部操作均在本機分支與隔離環境進行，未 Commit、Push、建立 PR、操作正式資料庫或真實付款。

| 驗收 | 實際結果 |
| --- | --- |
| 正式白板長時間閒置 | 兩個獨立 Chrome Context 登入隔離 Seed 帳號，在 Nginx 的 90 秒 WS proxy read timeout 之上閒置 95 秒；之後 Alice 新增節點，Bob 收到更新，MySQL 確認儲存。通過。 |
| 正式 WS 斷線與重連 | 依 Nginx 配置確認正式 `/collab/` 由 Main API 提供，停止隔離 Main API 容器使瀏覽器觀察到 WS close，再啟動；Bob 自動重連，收到 Alice 新增的節點，重新整理後仍存在。通過。測試前兩次誤停獨立 Collaboration 容器／只切換 Chrome offline，沒有使正式 WS 中斷，未列為通過。 |
| 範例房間有效期限 | 測試專用 `ttlMs=300`，不改正式兩小時設定；到期時活動編輯者 WS 以 4404 關閉、HTTP 查詢 404、WS 重連 404。通過。 |
| 正式檢視者 | 發現初始 Yjs Sync Step 2 被當成寫入，導致檢視者 WS 4403。現行修正只忽略檢視者初始同步回覆，後續更新仍以 4403 拒絕。瀏覽器可持續唯讀，單元測試確認本機草稿不寫入、接收編輯者更新、惡意更新不進資料庫。通過。 |
| HTTP 檢視者拒寫 | 發現 Yjs 保存管線將尚未落盤的 `BOARD_FORBIDDEN` 包成 HTTP 500；現行 API 只對未落盤且已知的 `BoardPersistenceError` 保留原狀態。隔離 MySQL 實測檢視者 PUT 為 403，圖形、留言、修訂、投影、Yjs Journal／Snapshot 均不變。通過。 |
| Email 驗證後接受正式邀請 | 隔離 Compose 無可用 SMTP／Google 驗證服務；未偽造驗證狀態。尚待外部服務與人工驗收。未驗證帳號接受邀請回 403，符合現行政策。 |
| 金流 | 既有 Stage fixture 的付款／簽章／通知測試 25 項通過；另以一次性 tmpfs MySQL 8.4 容器執行金流交易、唯一索引、併發通知與程序重建後補查 1 項通過，測試後容器已停止。未使用真實憑證或付款；真實第三方端到端仍待人工驗收。 |

### MySQL 目錄整理

整理前共 **43** 個檔案，整理後 **27** 個；移除 16 個歷史 MySQL 檔案。下列為完整結構，`migrations/` 的已發布 SQL 原文完全保留。

整理前：

```text
mysql/
  S13_歷史資料庫初始化.sql
  S13_歷史資料庫升級.sql
  S14_全新資料庫初始化.sql
  S14_舊庫升級不支援.sql
  建立API帳號及權限.sql
  建立註冊帳號資料表.sql
  建立資料庫.sql
  建立金流訂單資料表.sql
  查詢目前資料庫內容.sql
  development/anonymous_dev.sql
  internal/README.md
  internal/migrations.json
  internal/candidates/s1015-board-access-mode.sql
  internal/diagnostics/s10_retirement_preflight.sql
  internal/diagnostics/s12_invitation_ownership_review.sql
  internal/diagnostics/s13_membership_overlap.sql
  internal/legacy/board_schema_install.sql
  internal/schema/s04-contract.json
  internal/schema/s05-contract.json
  internal/schema/s06-contract.json
  internal/schema/s07-contract.json
  internal/schema/s08-contract.json
  internal/schema/s09-contract.json
  internal/schema/s13-board-contract.json
  internal/schema/s14-contract.json
  migrations/001_board_persistence.sql
  migrations/002_anonymous_sessions.sql
  migrations/003_board_guest_access.sql
  migrations/004_team_project_access.sql
  migrations/005_board_team_permissions.sql
  migrations/006_board_team_guest_invitations.sql
  migrations/007_board_favorites.sql
  migrations/007_comments.md
  migrations/007_comments.sql
  migrations/007_team_member_identity.sql
  migrations/008_board_comment_projection_state.md
  migrations/008_board_comment_projection_state.sql
  migrations/008_project_membership.sql
  migrations/009_board_ownership.sql
  migrations/010_board_member_sharing.sql
  migrations/011_metadata_events.sql
  migrations/comments-backfill.md
  tests/test_comments_migration.py
```

整理後：

```text
mysql/
  S14_全新資料庫初始化.sql
  S14_舊庫升級不支援.sql
  建立API帳號及權限.sql
  建立註冊帳號資料表.sql
  建立資料庫.sql
  建立金流訂單資料表.sql
  查詢目前資料庫內容.sql
  internal/README.md
  internal/migrations.json
  internal/schema/s14-contract.json
  migrations/001_board_persistence.sql
  migrations/002_anonymous_sessions.sql
  migrations/003_board_guest_access.sql
  migrations/004_team_project_access.sql
  migrations/005_board_team_permissions.sql
  migrations/006_board_team_guest_invitations.sql
  migrations/007_board_favorites.sql
  migrations/007_comments.md
  migrations/007_comments.sql
  migrations/007_team_member_identity.sql
  migrations/008_board_comment_projection_state.md
  migrations/008_board_comment_projection_state.sql
  migrations/008_project_membership.sql
  migrations/009_board_ownership.sql
  migrations/010_board_member_sharing.sql
  migrations/011_metadata_events.sql
  migrations/comments-backfill.md
```

配套移除 S04～S09 升級 runner、S10 歷史匯入／預檢工具、S13 與舊安裝器產生器，以及只驗證已退場資料庫版本／匿名機制的測試。V4.1 白板／004 留言的歷史 MySQL 測試也已退場；現行分享、團隊、專案、金流、Yjs／留言、Worker 測試保留，S14 白板留言另由真實 MySQL／瀏覽器案例驗證。原作者手寫的五份根目錄 SQL 全數保留。未改寫任何 `mysql/migrations/*.sql`；`migrations.json` 僅將現行 `schemaVersion` 改為 S14，所有 Migration ID、相依、路徑與 SHA-256 保持原值。原始 Migration SQL 裡的舊 runner 註解因校驗碼不可改，僅作歷史文字。舊庫自動升級從此不受支援，不得把這些 SQL 用於 S14 庫。

### 最終自動驗收

| 項目 | 結果 |
| --- | --- |
| API／Worker 完整測試 | 343 項：340 通過、0 失敗、3 跳過。原先 390 項中的純歷史案例已退場；3 個專用 MySQL 案例在完整測試中跳過，均已用隔離環境單獨執行通過，不把通用執行的跳過算成通過。 |
| Web／Shared 測試 | 178 通過、0 失敗、0 跳過。 |
| 白板鎖定 MySQL／瀏覽器 | 全新一次性 MySQL 8.4 容器，3 通過、0 失敗；含正式 viewer 403、編輯器、留言、模板、重連。 |
| 範例房間 API／WS | 5 通過，含短效期活動 WS 關閉與重連拒絕。 |
| 隔離 S14 MySQL ACL | 1 通過；`db:verify --target=overdrive` 通過。唯讀實查 28 表、205 欄、44 外鍵，七張舊表為 0。 |
| 隔離金流 MySQL | 專用 tmpfs MySQL 8.4、假 Stage 憑證，1 通過，0 失敗；容器已停止。此項在通用 API suite 因未設定專用環境而跳過，單獨執行才列為通過。 |
| 隔離 Audit Log／Event Outbox MySQL | 專用 tmpfs MySQL 8.4、S14 Contract，交易順序、回滾、獨立 feed 與現行結構檢查 1 通過；容器已停止。首次執行揭露舊預檢仍查已退場的 `board_access_settings`，改以 S14 Ledger、表數與 Outbox 外鍵檢查後重跑通過。 |
| 產生器與一致性 | `npm run db:generate`、`npm run check`（含 `db:check`、TypeScript）通過，已發布 Migration 校驗碼及 ERD 一致。 |
| Production Build | 通過；仍有既有大型 bundle 與套件 directive 警告。 |
| Git | `git diff --check`、`git diff --cached --check` 通過；無 Commit／Push／PR。 |

此輪範例與正式協作、Schema 及本機部署回歸有實測結果。**真實外部 Email 驗證後接受邀請、真實第三方金流端到端操作未執行，不列為通過；依本次結案範圍決定，兩者不納入本次驗收，亦不作為本次 Git 提交與 PR 的阻擋條件。**既有功能與自動化測試保留。前文各階段的「待人工驗收」及當時交付判定為歷史紀錄，不代表新增了測試結果。

### 本機分支完整 Git 異動（驗收結束時）

下列包含先前 S14 移植及本輪整理的全部工作區異動。前兩欄分別是暫存區／工作區；`??` 為未追蹤。`MD`、`RD`、`AD` 代表先前暫存與本輪刪除並存，提交前應由使用者逐檔確認暫存內容。

```text
## feature/guest-retirement-demo-collaboration
M  .env.example
M  .gitignore
MM AGENTS.md
MM README.md
 D apps/api/scripts/importS1014.js
 D apps/api/scripts/legacyAccountSchemaS04.js
 D apps/api/scripts/migrateS04.js
 D apps/api/scripts/migrateS05.js
 D apps/api/scripts/migrateS06.js
 D apps/api/scripts/migrateS07.js
 D apps/api/scripts/migrateS08.js
 D apps/api/scripts/migrateS09.js
 D apps/api/scripts/migrateS10.js
 D apps/api/scripts/s08LegacySharing.js
 D apps/api/scripts/s1015ImportAcl.js
 D apps/api/scripts/s10LegacyPlan.js
M  apps/api/src/boardModules/boardAccessMode.js
 M apps/api/src/boardModules/boardCollaboration.js
 M apps/api/src/boardModules/boardHttpApi.js
M  apps/api/src/boardModules/boardOwnership.js
 M apps/api/src/boardModules/boardPersistenceService.js
M  apps/api/src/boardModules/boardShareRepository.js
M  apps/api/src/boardModules/personalBoardAcl.js
M  apps/api/src/boardModules/teamBoardAcl.js
A  apps/api/src/demoRooms.js
M  apps/api/src/executionServer.js
M  apps/api/src/metadataJournal.js
MM apps/api/src/schemaContract.js
M  apps/api/src/server.js
MD apps/api/test/anonymousDevAcl.test.js
MD apps/api/test/anonymousSessions.mysql.test.js
 M apps/api/test/boardCollaboration.websocket.test.js
M  apps/api/test/boardGuestAccess.test.js
 D apps/api/test/boardPersistence.mysql.test.js
MD apps/api/test/boardSchemaInstaller.test.js
MD apps/api/test/commentCollaboration.mysql.test.js
 D apps/api/test/comments-mysql.test.js
 D apps/api/test/databaseManager.mysql.test.js
AM apps/api/test/demoRooms.test.js
M  apps/api/test/httpPayloadAndDeployment.test.js
R  apps/api/src/boardModules/anonymousDevAcl.js -> apps/api/test/legacy-fixtures/anonymousDevAcl.js
R  apps/api/src/anonymousSessions.js -> apps/api/test/legacy-fixtures/anonymousSessions.js
R  apps/api/src/boardModules/guestAccess.js -> apps/api/test/legacy-fixtures/guestAccess.js
 M apps/api/test/mysqlBoardManagement.test.js
M  apps/api/test/s02MemberMode.test.js
MD apps/api/test/s04Schema.mysql.test.js
MD apps/api/test/s04Schema.test.js
 M apps/api/test/s05Team.test.js
MM apps/api/test/s08BoardSharing.test.js
 M apps/api/test/s09Metadata.test.js
 D apps/api/test/s1014Import.mysql.test.js
 D apps/api/test/s1015Import.mysql.test.js
 D apps/api/test/s10LegacyMigration.test.js
 M apps/api/test/s10Metadata.mysql.test.js
A  apps/api/test/s14Database.mysql.test.js
A  apps/api/test/s15Release.test.js
M  apps/web/index.html
M  apps/web/src/app/App.tsx
M  apps/web/src/app/routes.ts
M  apps/web/src/features/payments/useTemplateAccess.ts
A  apps/web/src/features/workflow/api/demoRooms.ts
M  apps/web/src/features/workflow/boards.ts
M  apps/web/src/features/workflow/collaboration/useCollaborativeWorkflow.ts
M  apps/web/src/features/workflow/components/WorkflowEditor.tsx
A  apps/web/src/pages/DemoBoardPage.tsx
M  apps/web/src/pages/LandingPage.tsx
M  apps/web/src/styles/workspacePages.css
 M apps/web/test/browser/board-lock-run.mjs
A  apps/web/test/browser/demo-collaboration.browser.mjs
M  apps/web/vite.config.ts
MM docs/DATABASE_ARCHITECTURE.md
M  docs/QUICK_TUNNEL_WINDOWS.md
AM docs/S14_IMPLEMENTATION_REVIEW.md
AM docs/S15_RELEASE_REVIEW.md
 M docs/issue74.md
M  infra/README.md
M  infra/compose.yaml
M  infra/nginx/default.conf
RD mysql/OVERDRIVE_V4.2_S13_全新資料庫初始化.sql -> mysql/S13_歷史資料庫初始化.sql
RD mysql/OVERDRIVE_V4.2_S13_既有資料庫版本升級.sql -> mysql/S13_歷史資料庫升級.sql
AM mysql/S14_全新資料庫初始化.sql
AM mysql/S14_舊庫升級不支援.sql
 D mysql/development/anonymous_dev.sql
AM mysql/internal/README.md
 D mysql/internal/candidates/s1015-board-access-mode.sql
AD mysql/internal/diagnostics/s10_retirement_preflight.sql
AD mysql/internal/diagnostics/s12_invitation_ownership_review.sql
AD mysql/internal/diagnostics/s13_membership_overlap.sql
 D mysql/internal/legacy/board_schema_install.sql
M  mysql/internal/migrations.json
 D mysql/internal/schema/s04-contract.json
 D mysql/internal/schema/s05-contract.json
 D mysql/internal/schema/s06-contract.json
 D mysql/internal/schema/s07-contract.json
 D mysql/internal/schema/s08-contract.json
 D mysql/internal/schema/s09-contract.json
 D mysql/internal/schema/s13-board-contract.json
A  mysql/internal/schema/s14-contract.json
 M mysql/migrations/007_comments.md
 M mysql/migrations/comments-backfill.md
 D mysql/tests/test_comments_migration.py
M  package.json
 D scripts/database/build-board-schema-sql.mjs
MD scripts/database/build-overdrive-schema-sql.mjs
A  scripts/database/build-s14-schema-sql.mjs
M  scripts/database/db-plan.mjs
MM scripts/database/generate.mjs
M  scripts/database/migration-manifest.mjs
M  scripts/start-cloudflare.ps1
M  scripts/start-local.ps1
AM seeds/seed.js
AM seeds/測試假資料與操作驗證手冊.md
?? apps/web/test/browser/s14-deployment.browser.mjs
?? apps/web/test/browser/s14-long-reconnect.browser.mjs
?? apps/web/test/browser/s14-seed-acl.browser.mjs
```

## PR #127 主線整合後的資料庫補充

主線新增密碼重設流程與已發布 Migration 012_account_password_resets.sql。現行 S14 Contract 與全新初始化 SQL 已加入 account_password_resets，結構由先前驗收的 28 表／205 欄／44 外鍵更新為 **29 表／211 欄／45 外鍵**。前文 28 表實測數字保留為當時紀錄；合併後的全新隔離 MySQL 初始化與白板瀏覽器測試已重跑通過。原先 28 表的 S14 實例不會自動升級，也不得直接重跑全新初始化 SQL 來變更舊庫。
