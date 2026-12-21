# Seed Data Import

本手冊適用於符合現行 S14 契約（30 張表）的隔離 MySQL 8.4 實例，以及組員明確選擇的本機 S14 開發資料庫。Seed 不屬於正式初始化 SQL，不執行 DDL，不會寄信或呼叫金流。以下「預期」並非本次已驗收結果；實際執行結果見本文末尾。

## 建立與安全界線

### 組員既有本機開發庫（可用 3306）

Windows 在專案根目錄執行 `npm.cmd run db:seed:local`。首次讀不到預設 MySQL 公鑰時，輸入 `y` 並同意 Windows 管理員提示，腳本會將公鑰存到 `.tmp/s14-seed-public-key.pem`。只有取得公鑰的程序會提權。取消授權或複製失敗時，終端會顯示手動複製指令，資料庫尚未連線。

若根目錄 `.env` 明確設定 `MYSQL_HOST=127.0.0.1`、`MYSQL_DATABASE=overdrive`，且 `MYSQL_PORT` 是 3306 或未設定，腳本會讀取其中的 `MYSQL_USER`、`MYSQL_PASSWORD`。否則由你輸入 MySQL 帳密，密碼不會顯示。腳本先唯讀檢查 UUID 與 S14 契約。核對畫面上的目標後，只有確認是可寫入假資料的個人開發庫才在 `[y/N]` 提示輸入 `y`，再以隱藏輸入設定測試帳號密碼。直接按 Enter 會取消。原有手動指令如下。

只有確認 `127.0.0.1:3306` 的 `overdrive` 是**自己電腦、可加入測試資料的 S14 開發庫**時，才改用下列設定。Seed 不會更新資料表；若不符合現行 S14 契約，會拒絕執行。先備份想保留的資料；此模式禁止 `db:seed:reset`，避免刪除其他組員或自己後來建立的資料。原本的隔離模式仍使用下方步驟。

```powershell
$env:MYSQL_SEED_TARGET='local-dev'
$env:MYSQL_SEED_HOST='127.0.0.1'
$env:MYSQL_SEED_PORT='3306'
$env:MYSQL_SEED_DATABASE='overdrive'
$env:MYSQL_SEED_SERVER_UUID='<此本機 MySQL 查得的 @@server_uuid>'
$env:MYSQL_SEED_SERVER_PUBLIC_KEY_PATH='.tmp/s14-seed-public-key.pem'
$env:MYSQL_SEED_USER='<本機開發庫帳號>'
$env:MYSQL_SEED_PASSWORD='<本機開發庫密碼>'
$env:SEED_TEST_PASSWORD='<自訂 8–32 字測試登入密碼>'
npm run db:seed
npm run db:seed:check
```

UUID 用 `SELECT @@server_uuid, DATABASE(), @@port;` 查詢；公鑰取得方式見下方第 3 步。不要把密碼或公鑰以外的憑證提交到 Git。完成一次設定後，同一個 PowerShell 視窗可重跑 `db:seed`；已存在的固定 Seed 資料不會重複插入。

1. 在獨立 MySQL 8.4 實例建立空的 `overdrive` schema，匯入 `mysql/S14_全新資料庫初始化.sql`。不要連接正式資料庫或沿用正式資料卷。
2. 以唯讀查詢 `SELECT @@server_uuid, DATABASE(), @@port;` 取得該隔離實例的 server UUID，核對連線目標。
3. 從這個隔離 MySQL 實例取得 `caching_sha2_password_public_key_path` 指向的**公鑰**，存至被 Git 忽略的 `.tmp/s14-seed-public-key.pem`，供 MySQL 驗證時釘選；不要啟用不受信任的公鑰自動擷取。
4. 在目前 PowerShell 工作階段設定下列環境變數。密碼僅放在本機環境，勿提交 `.env` 或命令執行紀錄：

```powershell
$env:MYSQL_SEED_ISOLATED='YES'
$env:MYSQL_SEED_HOST='127.0.0.1'
$env:MYSQL_SEED_PORT='<隔離實例對外埠，不能是 3306>'
$env:MYSQL_SEED_DATABASE='overdrive'
$env:MYSQL_SEED_SERVER_UUID='<已核對的 @@server_uuid>'
$env:MYSQL_SEED_SERVER_PUBLIC_KEY_PATH='.tmp/s14-seed-public-key.pem'
$env:MYSQL_SEED_USER='<隔離實例帳號>'
$env:MYSQL_SEED_PASSWORD='<隔離實例密碼>'
$env:SEED_TEST_PASSWORD='<自訂 8–32 字，含大小寫英文與數字的測試密碼>'
npm run db:seed
npm run db:seed:check
```

`db:seed` 會先驗證 server UUID、S14 Schema Contract 及資料表清單，再在交易中建立資料。`db:seed:check` 只讀取及列出各表筆數、外鍵數與 Seed 帳號／白板數。重複執行 `db:seed` 不重複插入已存在的固定關聯資料，也不重設既有測試帳號密碼。`npm run db:seed:reset` 僅刪除這組固定測試白板、團隊、專案和測試帳號；若有其他資料引用它們，交易會因外鍵失敗而回滾，請勿強制關閉外鍵。重建方式為 `reset` 後重新 `seed`。重建前先備份隔離庫。

## 帳號與關聯

首次在個人開發庫匯入時，登入帳號為 `alice@test.com`、`bob@test.com`、`carol@test.com`、`dave@test.com`、`erin@test.com`。如果該庫已存在舊版種子帳號，腳本會沿用下表的舊地址與既有白板關聯；成功後會顯示實際登入地址。隔離模式仍沿用下表地址。

所有帳號使用同一個由操作人於 `SEED_TEST_PASSWORD` 設定的密碼，由既有 `registerAccount` 實作產生 scrypt hash。**沒有預設密碼寫入 Git**。以網站一般 Email／密碼入口登入；這些不是 Google OAuth 帳號。

| Email | 身分與預期用途 |
|---|---|
| `s14-seed-alice@example.test` | Alpha 團隊擁有者；個人、團隊與私人專案白板建立者 |
| `s14-seed-bob@example.test` | Alpha 編輯者；受限白板指定編輯者；個人白板待接受邀請 |
| `s14-seed-carol@example.test` | Alpha 檢視者；受限白板指定檢視者；個人白板已接受邀請 |
| `s14-seed-dave@example.test` | Beta 團隊擁有者；跨團隊未授權對照 |
| `s14-seed-erin@example.test` | Beta 編輯者；Alpha 團隊待接受邀請 |

```text
Alice ─owns─ Alpha ─contains─ Seed private project ─contains─ project-private
                 ├─ team-open
                 └─ team-restricted ─rules─ Bob(editor), Carol(viewer)
Alice ─owns─ personal ─accepted invite─ Carol(viewer)
                       └─ pending invite─ Bob(editor)
Dave  ─owns─ Beta  ─contains─ Seed Beta project
                 └─ other-team
Erin  ─member─ Beta; Alpha invitation pending
```

固定白板 ID 為 `board-1766000000000-s14seedpersonal`、`board-1766000000000-s14seedteamopen`、`board-1766000000000-s14seedteamrestricted`、`board-1766000000000-s14seedprojectprivate`、`board-1766000000000-s14seedotherteam`。此格式符合正式白板 API 的 ID 驗證，能直接在編輯器開啟。其餘主鍵由腳本的固定命名空間推導，會員 ID 則取自既有註冊函式產生的 UUID。白板 `created_by_user_id`、`owner_user_id`／`direct_team_id`／`project_id` 遵守 S14 的互斥歸屬限制；只有團隊與專案白板有 `access_mode`。

## 30 張表配置

以下數字是**全新空庫匯入後預期由 Seed 增加的筆數**，不是現場實測筆數。`schema_migrations` 由正式初始化 SQL 管理。其餘標記 0 的表由實際 API、WebSocket 或付款測試建立，避免直接寫入與商業流程不一致的資料。

| 資料表 | Seed 新增 | 用途／關鍵關聯 |
|---|---:|---|
| `user_accounts` | 5 | 五位虛構正式會員；Email 唯一；密碼由註冊函式雜湊 |
| `account_sessions` | 0 | 登入 API 建立有效 Session；登出刪除，逾期由服務邏輯判定 |
| `account_login_verifications` | 0 | 僅真實 Google OAuth＋SMTP 流程產生；不能把虛構 Google 帳號當成可登入帳號 |
| `account_password_resets` | 0 | 密碼重設請求流程產生權杖雜湊；Seed 不直接插入 |
| `members` | 0 | 舊相容會員資料；不為 Seed 建立不必要映射 |
| `teams` | 2 | Alpha／Beta；`owner_user_id` 指向 Alice／Dave |
| `team_members` | 5 | 兩團隊各自的擁有者、編輯者、檢視者 |
| `team_invitations` | 1 | Erin 待加入 Alpha；指向 Alpha、Alice、Erin |
| `projects` | 2 | 各屬 Alpha／Beta；Alpha 為 Private |
| `project_members` | 3 | Alpha：Alice、Bob；Beta：Dave；來源為團隊 |
| `boards` | 5 | 個人、開放團隊、受限團隊、私人專案、另一團隊 |
| `board_modules` | 5 | 使用現有 React Flow 圖形拆分函式建立每張白板的 canvas 模組，讓正式編輯器可讀取 |
| `workflows` | 5 | 每張白板的 workflow 模組；Alice 個人白板含 Manual Trigger → Set → Output，多筆輸入 |
| `board_yjs_snapshots` | 5 | 使用現有白板初始化函式產生有效 Yjs 快照與狀態向量；與五張白板模組資料一致 |
| `board_yjs_updates` | 0 | 真實 Yjs 編輯後產生；`update_hash` 必須對應真實更新 |
| `orders` | 0 | 只透過隔離環境的訂單 API／金流測試建立 |
| `order_items` | 0 | 跟隨訂單 API；不得單獨插入不一致明細 |
| `payment_attempts` | 0 | 由付款測試建立；不可呼叫正式金流 |
| `payment_notifications` | 0 | 由隔離測試的已驗證 callback 建立 |
| `payment_jobs` | 0 | 跟隨通知處理流程建立；不得讓正式 Worker 處理假事件 |
| `schema_migrations` | 0 | 初始化 SQL 自行記錄版本；Seed 不碰校驗值 |
| `board_invitations` | 2 | Bob 待接受；Carol 已接受，皆指向個人白板 |
| `board_members` | 1 | Carol 個人白板檢視者；外鍵指向已接受邀請 |
| `board_member_rules` | 2 | 受限團隊白板 Bob 編輯、Carol 檢視 |
| `audit_logs` | 0 | 透過 API 操作時自動產生，Seed 不偽造稽核行為 |
| `event_outbox` | 0 | 隨 Audit Log 的服務流程產生，Seed 不偽造投遞事件 |
| `board_favorites` | 2 | Alice 收藏個人白板，Bob 收藏開放團隊白板 |
| `comments` | 0 | 由編輯器的 Yjs 留言及投影流程建立；Seed 不直接插入不同步的 SQL 留言 |
| `comment_notifications` | 0 | 由留言操作及權限檢查產生，Seed 不直接派送通知 |
| `board_comment_projection_state` | 5 | 五張 Seed 白板的初始空留言投影收據；新增留言後由正式 Yjs 流程更新 |

## 權限與操作驗證

| 白板 | Alice | Bob | Carol | Dave | Erin | 預期結果 |
|---|---|---|---|---|---|---|
| personal | 擁有者 | 待接受邀請 | 已接受檢視者 | 無 | 無 | Bob 接受前不得編輯；Carol 只讀 |
| team-open | 擁有者 | 團隊編輯者 | 團隊檢視者 | 無 | 無 | Alpha 成員依角色存取 |
| team-restricted | 擁有者 | 指定編輯者 | 指定檢視者 | 無 | 無 | 其他 Alpha 成員須明確規則 |
| project-private | 擁有者 | 專案編輯者；仍受白板存取模式限制 | 未受私人專案授權 | 無 | 無 | 擁有者及指定成員可存取私人專案；白板另依指定成員規則判斷 |
| other-team | 無 | 無 | 無 | 擁有者 | Beta 編輯者 | Alpha 成員不可跨團隊讀取 |

1. Alice、Bob 在獨立瀏覽器登入，開啟 `team-open`；Alice 新增／移動節點，Bob 應收到即時更新。刷新後節點仍應存在。此項須實際觀察 WebSocket 與 Yjs 保存結果。
2. Carol 開啟 `team-restricted`：可閱讀，不得修改節點、儲存變更或執行工作流程。Dave／Erin 開啟 Alpha 白板應拒絕；Beta 白板反向驗證。
3. Bob 在個人白板邀請收件匣接受邀請前後，分別驗證拒絕／允許編輯；Carol 的檢視權限保持不變。撤銷後應立即失去存取權。
4. Alice 開啟個人白板，執行持久化的 Manual Trigger → Set → Output 流程：輸入 `{value:3}`、`{value:7}`，預期兩筆輸出分別含 `copied:3`、`copied:7`。刷新後重新開啟，檢查節點及資料仍在。
5. 測試重命名、匯出、匯入與刪除時，先以 UI 建立**額外**測試白板，不要刪除固定 Seed 白板；驗證清單、保存與重新載入。
6. Alice 取消／重新加入個人白板收藏；在正式編輯器以 Alice／Carol 實際新增留言與回覆，檢查重新整理後內容及 `comments` 投影。Seed 不預建留言，因直接插入資料表不會產生 Yjs 原始狀態，網站會顯示空白留言。API 的 Audit Log／Event Outbox 應記錄實際授權操作，而非本 Seed 直接寫入。

### 九種節點與邊界情境

Seed 的持久化工作流程只有三種節點。以下是用該白板複製為額外測試白板後，在既有編輯器逐一替換／插入節點的**人工操作計畫**；九種節點的自動化契約由 `apps/worker/test/workflow-node-regression.test.js` 覆蓋。HTTP Request 只能呼叫隔離環境允許的測試端點，不能把外部正式 API Key 放進資料。

| 節點 | 操作與預期 |
|---|---|
| Manual Trigger | 使用既有 `{value:3}`、`{value:7}`，應產生兩筆 INPUT |
| HTTP Request | 指向隔離測試 HTTP 端點，核對每筆回應與逾時／錯誤；不得使用正式 API |
| Filter | 條件 `value > 5`，預期只留下 `{value:7}`；無匹配條件應為零筆 |
| Set | Fixed 欄位與 `{{$json.value}}` Expression 並存；預期兩筆 `copied` 為 3、7 |
| Sort | 以 `value` 由大到小，預期順序 7、3 |
| Limit | 限制為 1 筆，預期只保留第一筆；0 筆時不應安排下游工作 |
| IF | 條件 `value > 5`，3 走 False、7 走 True，兩個連線埠分開核對 |
| Output | 接收上游輸入；不應自行生成額外資料 |
| Split Out | 將輸入中的陣列欄位展開，核對逐筆項目與原始欄位 |

跨節點 Expression 可在第二個 Set 節點使用 `{{$node["set"].item.json.copied}}`，預期依相同 item 對應 3、7；不要讓不相干節點的資料補位。Pin／Unpin、INPUT／OUTPUT 多批次、Data Viewer 的 Schema／Table／JSON、零筆與執行錯誤均須由真實編輯器或既有 Worker 測試驗證，Seed **沒有假裝建立這些節點的可操作白板**。

Email 驗證的有效、過期、錯誤次數超限情境屬 Google OAuth＋SMTP 驗證流程。此 Seed 不建立虛構 Google `sub` 或偽造有效驗證碼；須以隔離的 OAuth／SMTP 測試替身或現有 API 自動化測試驗證。密碼登入帳號不應被描述成「已完成 Google Email 驗證」。有效 Session 由上述帳號登入產生；過期／撤銷應在隔離測試中驗證，不能將 Seed SQL 的任意 token 當成有效 Cookie。

訂單、付款成功／失敗／待付款、通知與工作，以及 Audit Log／Event Outbox，應由既有隔離 API／Worker 整合測試產生及核對。請勿在可對外付款的環境執行這些操作。範例白板仍由 Node.js 記憶體房間及 IndexedDB 處理，沒有 MySQL Seed 資料。

## 執行紀錄與故障排除

| 項目 | 預期 | 本次實際結果 |
|---|---|---|
| S14 初始化 | 28 表、44 FK，七張退場表不存在 | 本次新建無資料卷 MySQL 8.4.13 容器，初始化成功；`db:seed:check` 實查 28 表、44 FK。七張表的缺席由完整 Schema Contract 驗證 |
| Seed 第一次、重複匯入 | 5 帳號、5 白板，無重複資料 | 兩次執行均為 5 帳號、5 白板；28 表筆數見上表，`schema_migrations` 另有初始化產生的 1 筆 |
| Seed reset／重建 | 只清理本組資料，重建後關聯完整 | reset 後測試資料為零，重新 seed 後回到 5 帳號、5 白板；無外鍵錯誤 |
| 密碼與 ACL | 正確密碼登入，Bob 可編輯開放團隊白板，Carol 在受限白板只讀，Dave 跨團隊拒絕，Bob 待接受邀請無權限 | `db:seed:check` 直接呼叫現有 `verifyAccount` 與 ACL Adapter，以上斷言通過 |
| Seed 工作流程 | 兩筆輸入，Set 輸出 `copied` 為 3、7 | `db:seed:check` 從 MySQL 讀取 graph，呼叫現有 Worker Engine，斷言通過 |
| API／Worker 完整回歸 | 無失敗 | 388 項：375 通過、0 失敗、13 跳過；跳過不得算通過 |
| Web／Shared、TypeScript、Build | 通過 | Web／Shared 175 通過；`npm run check`、`npm run build` 通過，Build 有既有 bundle 大小／directive 警告 |
| 九種節點的 Seed 白板、Google 驗證、付款、多人瀏覽器操作 | 依上述步驟 | 本次未建立或未執行；不得列為通過 |

若出現 `Server UUID mismatch`、Schema Contract 不符或 29 表數量不符，立即停止，重新檢查目標連線，不要修改防護條件。若因外鍵造成 reset 失敗，表示其他測試資料仍引用 Seed 帳號或白板；先在隔離庫核對並處理引用，再重試，不能使用 `FOREIGN_KEY_CHECKS=0` 強制刪除。

## 歷史 SQL 與現行入口

現行專案只以 S14 SQL 建立全新資料庫。S13 初始化／升級 SQL 與純歷史相容性測試已退場；原內容可由 Git 歷史查閱。已發布 Migration 的原始 SQL、ID、相依及 SHA-256 校驗清單仍保留，`npm run db:check` 會驗證完整性。這些歷史 Migration 不應套用到 S14 測試庫。
