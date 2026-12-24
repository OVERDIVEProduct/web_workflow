# 測試假資料匯入與驗證

> 若 Windows PowerShell 因執行原則封鎖 `npm.ps1`，可將下列指令的 `npm` 改為 `npm.cmd`，例如 `npm.cmd --version`。

適用於 MySQL 8.4、S14 修訂 015。只想更新資料庫的人請看[組員操作手冊](../docs/DATABASE_MIGRATION_GUIDE.md)。Seed 只加入測試資料，不改資料表結構、不寄信、不呼叫金流。

## 組員既有本機開發庫（可用 3306）

**快捷指令只連到 `127.0.0.1:3306/overdrive`**，不會跟著 `.env` 切換到其他埠。只用於自己管理且允許加入假資料的開發庫。禁止連到轉送埠、正式庫或共用庫。

1. 在專案根目錄的 PowerShell 執行 `npm run db:status:local`。核對埠、完整 UUID 及「已是目前版本」。若需更新，先依[更新步驟](../docs/DATABASE_MIGRATION_GUIDE.md#檢查與更新個人開發庫)處理，並[備份](../docs/DATABASE_MIGRATION_GUIDE.md#備份與失敗復原)要保留的資料。
2. 在一般 PowerShell 執行下方指令。若根目錄 `.env` 明確設定 `MYSQL_HOST=127.0.0.1`、`MYSQL_DATABASE=overdrive`、`MYSQL_PORT=3306`（或省略埠），且有 `MYSQL_USER` 和 `MYSQL_PASSWORD`，腳本會讀取帳密，否則會詢問本機 MySQL 帳密。

```powershell
npm run db:seed:local
```

3. 畫面出現 `S14 verified` 時，再次核對 UUID。確定是你的個人開發庫才輸入 `y`。直接按 Enter 會取消。接著輸入**測試會員的登入密碼**，8～32 字元，含大寫、小寫英文字母及數字。請勿沿用 MySQL 密碼。

腳本會依序執行 `db:seed` 和 `db:seed:check`。成功時核對 `schemaTables = 32`、`foreignKeys = 51`、`accounts = 5`、`boards = 5`。用最後顯示的 `loginEmails` 登入。匯入與檢查是分開的步驟，檢查失敗時，資料可能已經寫入。

### 公鑰與重跑

- 第一次無法讀取 MySQL 公鑰時，腳本會先詢問是否允許一次 Windows 管理員提示。僅複製公鑰的程序需要提權。確認來自同一實例後才同意，成功後會沿用 `.tmp/s14-seed-public-key.pem`。
- 自訂安裝路徑或更換實例時，先以 Workbench 核對 `SELECT @@server_uuid, @@datadir, @@caching_sha2_password_public_key_path;`。相對路徑以該實例的資料目錄為準。可用 `npm run db:seed:local -- -PublicKeyPath "已確認的公鑰完整路徑"` 指定可讀的公鑰。不要複製私鑰。
- 既有測試資料以固定 ID 沿用。重跑請輸入原本的測試登入密碼，不會重設舊密碼、改名或還原已操作的邀請。若曾經接受邀請、修改權限或工作流程，初始狀態檢查可能失敗。先核對現況，不要清庫或重設。
- 匯入前請先確認下列 Email 沒有被其他會員使用。若同一 Email 的顯示名稱與預期的測試帳號不符，匯入會停止。保留該帳號，改到隔離實例測試。

## 帳號與關聯

下表是首次匯入時的角色。舊庫若已有舊版測試帳號，整組沿用第二欄地址。所有帳號透過一般 Email 和密碼登入，沒有預設密碼或 Google 登入資料。

| 個人開發庫 | 舊版及隔離庫 | 身分與測試用途 |
| --- | --- | --- |
| `alice@test.com` | `s14-seed-alice@example.test` | 測試甲組擁有者，建立個人、團隊及私人專案白板 |
| `bob@test.com` | `s14-seed-bob@example.test` | 甲組編輯者，個人測試白板的邀請尚未接受 |
| `carol@test.com` | `s14-seed-carol@example.test` | 甲組檢視者，個人測試白板已接受檢視邀請 |
| `dave@test.com` | `s14-seed-dave@example.test` | 測試乙組擁有者，驗證跨團隊無權存取 |
| `erin@test.com` | `s14-seed-erin@example.test` | 乙組編輯者，尚未接受甲組邀請 |

測試甲組（Alpha）有「甲組私人專案」，測試乙組（Beta）有「乙組公開專案」。若要測試[白板分享與申請](../docs/board-sharing.md)，請先完成初始狀態檢查，再用不同瀏覽器設定檔登入。

## 自訂埠與隔離驗收

這一節供需要手動指定目標的人使用。請另開乾淨的終端，在已核對的 MySQL 8.4 實例準備好 S14 修訂 015，再按下表在本機工作階段設定變數。不要把密碼貼到指令歷史、文件或 Git。

| 設定 | 用途 |
| --- | --- |
| `MYSQL_SEED_TARGET=local-dev` | 只供本人個人開發庫，禁用 `db:seed:reset`。 |
| `MYSQL_SEED_ISOLATED=YES` | 僅限可拋棄的獨立實例，必須未設定 `MYSQL_SEED_TARGET`，不可用 3306。與上一列二選一。 |
| `MYSQL_SEED_HOST`、`MYSQL_SEED_PORT`、`MYSQL_SEED_DATABASE` | 固定 `127.0.0.1`、實際連線埠（1025～65535）、`overdrive`。 |
| `MYSQL_SEED_SERVER_UUID`、`MYSQL_SEED_SERVER_PUBLIC_KEY_PATH` | 已核對的完整 UUID、同一實例的公鑰路徑。 |
| `MYSQL_SEED_USER`、`MYSQL_SEED_PASSWORD`、`SEED_TEST_PASSWORD` | MySQL 帳號、MySQL 密碼及測試會員密碼。密碼透過本機秘密管理工具或隱藏輸入提供。 |

確認後執行 `npm run db:seed`，成功再執行 `npm run db:seed:check`，完成後關閉該終端。檢查包含結構、外鍵數、帳號與白板數、部分權限和範例工作流程。有提供測試密碼時另驗證 Alice 登入。`db:seed:reset` 有刪除及級聯影響，只能用於可拋棄的隔離庫，不能用來修復個人開發庫。

## 白板與資料表對照


固定白板 ID 為 `board-1766000000000-s14seedpersonal`、`board-1766000000000-s14seedteamopen`、`board-1766000000000-s14seedteamrestricted`、`board-1766000000000-s14seedprojectprivate`、`board-1766000000000-s14seedotherteam`。此格式符合正式白板 API 的 ID 驗證，能直接在編輯器開啟。其餘主鍵由腳本的固定命名空間推導，會員 ID 則取自既有註冊函式產生的 UUID。白板 `created_by_user_id`、`owner_user_id`／`direct_team_id`／`project_id` 遵守 S14 的互斥歸屬限制；只有團隊與專案白板有 `access_mode`。

## 32 張表配置

以下數字是**全新空庫匯入後預期由 Seed 增加的筆數**，不是現場實測筆數。`schema_migrations` 由正式初始化 SQL 管理。其餘標記 0 的表由實際 API、WebSocket 或付款測試建立，避免直接寫入與商業流程不一致的資料。

| 資料表 | Seed 新增 | 用途／關鍵關聯 |
|---|---:|---|
| `notifications` | 0 | 由真實的邀請、權限異動與審核交易產生 |
| `board_access_requests` | 0 | 由登入會員送出申請，不預先授權 |
| `user_accounts` | 5 | 五位測試會員，Email 唯一，密碼由註冊函式雜湊 |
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
| 個人測試白板（personal） | 擁有者 | 待接受邀請 | 已接受檢視者 | 無 | 無 | Bob 接受前不得編輯，Carol 只讀 |
| 甲組開放白板（team-open） | 擁有者 | 團隊編輯者 | 團隊檢視者 | 無 | 無 | 甲組成員依角色存取 |
| 甲組指定成員白板（team-restricted） | 擁有者 | 指定編輯者 | 指定檢視者 | 無 | 無 | 其他甲組成員須明確規則 |
| 私人專案白板（project-private） | 擁有者 | 專案編輯者，受白板存取模式限制 | 未受私人專案授權 | 無 | 無 | 私人專案資格與白板指定成員規則分別核對 |
| 乙組測試白板（other-team） | 無 | 無 | 無 | 擁有者 | 乙組編輯者 | 甲組成員不可跨團隊讀取 |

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

## 故障排除

若看到 `401 !== 200`（舊版提示）或「既有測試帳號密碼不符」，代表輸入的密碼未通過既有測試帳號驗證。重跑需使用原本的測試登入密碼，不是另設新密碼，也不是 MySQL 密碼。新版在新增資料前檢查所有既有測試帳號；舊版可能已提交資料才驗證失敗，不要清庫或重設。忘記原密碼時，使用網站既有密碼重設流程，或另開隔離測試庫。

若 UUID、Schema Contract 或實際結構不符，立即停止，核對目標及[版本狀態](../docs/DATABASE_MIGRATION_GUIDE.md#檢查與更新個人開發庫)。若隔離庫重設遇到外鍵錯誤，先檢查相依資料，禁止停用外鍵檢查強制刪除。

<details>
<summary>歷史驗收紀錄（早期 28 表版本，不適用於現行 015）</summary>

| 項目 | 預期 | 本次實際結果 |
|---|---|---|
| S14 初始化 | 28 表、44 FK，七張退場表不存在 | 本次新建無資料卷 MySQL 8.4.13 容器，初始化成功；`db:seed:check` 實查 28 表、44 FK。七張表的缺席由完整 Schema Contract 驗證 |
| Seed 第一次、重複匯入 | 5 帳號、5 白板，無重複資料 | 兩次執行均為 5 帳號、5 白板，`schema_migrations` 另有初始化產生的 1 筆 |
| Seed reset／重建 | 只清理本組資料，重建後關聯完整 | reset 後測試資料為零，重新 seed 後回到 5 帳號、5 白板；無外鍵錯誤 |
| 密碼與 ACL | 正確密碼登入，Bob 可編輯開放團隊白板，Carol 在受限白板只讀，Dave 跨團隊拒絕，Bob 待接受邀請無權限 | `db:seed:check` 直接呼叫現有 `verifyAccount` 與 ACL Adapter，以上斷言通過 |
| Seed 工作流程 | 兩筆輸入，Set 輸出 `copied` 為 3、7 | `db:seed:check` 從 MySQL 讀取 graph，呼叫現有 Worker Engine，斷言通過 |
| API／Worker 完整回歸 | 無失敗 | 388 項：375 通過、0 失敗、13 跳過；跳過不得算通過 |
| Web／Shared、TypeScript、Build | 通過 | Web／Shared 175 通過；`npm run check`、`npm run build` 通過，Build 有既有 bundle 大小／directive 警告 |
| 九種節點的 Seed 白板、Google 驗證、付款、多人瀏覽器操作 | 依上述步驟 | 本次未建立或未執行；不得列為通過 |

</details>

## 歷史 SQL 與現行入口

現行專案只以 S14 SQL 建立全新資料庫。S13 初始化／升級 SQL 與純歷史相容性測試已退場；原內容可由 Git 歷史查閱。已發布 Migration 的原始 SQL、ID、相依及 SHA-256 校驗清單仍保留，`npm run db:check` 會驗證完整性。既有個人開發庫只走明確登記的 S14 增量路徑，不重播歷史檔案。
