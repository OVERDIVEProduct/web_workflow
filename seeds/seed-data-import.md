# 測試資料匯入與驗證

> 若 Windows PowerShell 因執行原則封鎖 `npm.ps1`，可將下列指令的 `npm` 改為 `npm.cmd`，例如 `npm.cmd --version`。

適用於 MySQL 8.4、S14 修訂 017。只想更新資料庫的人請看[組員操作手冊](../docs/DATABASE_MIGRATION_GUIDE.md)。Seed 用於建立及升級測試資料，不改資料表結構、不寄信、不呼叫金流。

## 選擇要匯入的測試資料

在專案根目錄執行 `npm run db:seed:local`，再輸入選項編號。只想彩排就選 **2**，無須先匯入一般開發資料。

| 選項 | 用途 | 內容 |
| --- | --- | --- |
| 1 | 一般開發測試資料 | [五個帳號](#帳號與關聯)、3 個團隊、4 個專案、10 張白板，含 [S26 十項權限練習](#s26-十項權限練習) |
| 2 | Demo 展示資料 | [五個帳號、四個團隊、八個專案與 28 張白板](demo-guide.md)，四條獨立路線為宜蘭出團、單車調度、電商補貨與雙視窗協作。另有若晴的四張個人板 |
| 3 | 全部匯入 | 一般開發 10 張加上 Demo 28 張，合計 10 個帳號與 38 張白板 |
| 0 或直接按 Enter | 取消 | 不連線到資料庫 |

**只檢查、不匯入**時，執行 `npm run db:seed:local -- -CheckOnly`，依同一份選單選擇要檢查的資料。選 **3** 時，兩組共用一次輸入的測試密碼。若兩組原有密碼不同，請分兩次選 **1** 和 **2**，各自輸入原密碼。

**檢查不會對外送出請求。** 唯讀檢查與匯入後的自動檢查都只試跑符合預設內容的流程。YouBike 使用內建資料，檢查時不傳送 Discord 通知。若你改過一般測試白板的工作流程，工具會保留修改、跳過試跑並在 `warnings` 顯示原因。一般組的 `verifiedWorkflows` 為 `1` 表示預設流程通過，`0` 表示已略過。帳號、白板及權限仍會檢查。若新匯入的流程與預設內容不符，整筆匯入會回滾。

一般開發資料在匯入前會先核對所有已存在的測試帳號密碼。唯讀檢查會核對五個帳號及白板資料，並用 Alice 測試登入。Demo 的唯讀檢查會逐一驗證五個帳號。選 **3** 匯入時，若其中一組驗證失敗，這次新增的兩組資料會一起回滾。

## 組員既有本機開發庫（可用 3306）

**快捷指令只連到 `127.0.0.1:3306/overdrive`**，不會跟著 `.env` 切換到其他埠。只用於自己管理且允許加入測試資料的開發庫。禁止連到轉送埠、正式庫或共用庫。

1. 在專案根目錄的 PowerShell 執行 `npm run db:status:local`。核對埠、完整 UUID 及「已是目前版本」。若需更新，先依[更新步驟](../docs/DATABASE_MIGRATION_GUIDE.md#檢查與更新個人開發庫)處理，並[備份](../docs/DATABASE_MIGRATION_GUIDE.md#備份與失敗復原)要保留的資料。
2. 在一般 PowerShell 執行 `npm run db:seed:local`，依上表選擇資料。若根目錄 `.env` 明確設定 `MYSQL_HOST=127.0.0.1`、`MYSQL_DATABASE=overdrive`、`MYSQL_PORT=3306`（或省略埠），且有 `MYSQL_USER` 和 `MYSQL_PASSWORD`，腳本會讀取帳密，否則會詢問本機 MySQL 帳密。

3. 畫面出現 `S14 verified` 時，再次核對 UUID。確定是你的個人開發庫才輸入 `y`。直接按 Enter 會取消。接著輸入**測試會員的登入密碼**，8～32 字元，含大寫、小寫英文字母及數字。請勿沿用 MySQL 密碼。

工具在同一筆交易中匯入並檢查所選資料，全部通過才儲存，無須再執行檢查指令。若選 **3**，任一組驗證失敗都會撤銷本次兩組的變更。一般開發帳號請看 `loginEmails`，展示帳號和操作順序請看 [Demo 彩排手冊](demo-guide.md)。

### 已匯入一般開發資料，如何補上 S26？

1. 先確認個人開發庫已是修訂 017。執行 `npm run db:seed:local`，選 **1**，輸入原本的測試登入密碼。只想補上 S26 時，即使以前選過 **3**，這次也只需選 **1**。這個選項不會修改 Demo。
2. 原有五張白板會保留。同一批帳號會多出一個「S26 權限練習」團隊、兩個專案及五張白板。四張在專案內，第五張是 Alice 的個人白板。匯入後請先核對[初始權限](#s26-十項權限練習)。
3. 已有 S26 時，重跑會保留已修改的角色、已處理的邀請及已撤銷的權限。若看到 `warnings`，請核對目前狀態。重跑不會補發邀請或還原練習進度。需要重新演練初始情境時，請另用全新的隔離庫。

選 **1** 查看輸出的 `s26`，選 **3** 則看 `standard.s26`。`added` 表示這次是否新增 S26。`matched: 10` 表示十項練習的起始條件都符合，`changed` 列出與初始狀態不同的項目編號。例如恢復 Bob 的單板權限後，第 04 項會列在 `changed`。唯讀檢查不會真的接受邀請、下載白板或修改權限。

執行 `npm run db:seed:local -- -CheckOnly` 選 **1** 只會檢查，舊五張白板的資料不會自動升級。若固定白板缺少、遭移動或刪除，或資源歸屬與預期不符，工具會停止。請確認使用的資料庫及原本的擁有者，保留現有資料。

### Demo 重跑

**想預覽新版四個情境，請使用[全新隔離的展示環境](demo-guide.md#安全預覽)。** 選項 2 固定使用所在電腦的本機 3306。請勿為了換版而清空、重設或覆寫原庫。唯讀檢查只核對現有資料，無法建立新板或升級。

- **已匯入三人版**時，執行 `npm run db:seed:local`，選 **2**，輸入原 Demo 登入密碼。程式核對原三個帳號、團隊角色、專案及三張白板的歸屬後，增加兩個帳號、三個團隊、七個專案和 25 張白板。舊版預設姓名會加上角色標示，自訂姓名、原白板、留言和分享設定均保留。新的邀請及權限範例放在新白板上。
- **舊五人三團隊版**的電商與活動團隊擁有者不同。匯入及檢查都會停止，以免接管他人資料。請另用全新、獨立的個人開發庫展示新版，原庫繼續用原版工具。
- **已匯入四團隊版**時，重跑保留原團隊名稱、專案名稱、白板及內容，不補發邀請、不還原撤銷的權限。請以輸出的 `teams`、`projects`、`boards` 核對實際名稱。`verifiedWorkflows` 為使用固定範例成功試跑的流程數，全新匯入為 12，既有資料可能較少。`warnings` 會列出已略過的舊版、自訂流程或部分權限差異。兩張即時站點板驗證時使用固定資料，只有在網站上自行執行才會向市府查詢。
- **匯入失敗**時，若原帳號密碼、團隊角色或資源歸屬不符、白板被移動或刪除，或新增的 Email 已有人使用，請核對現況。工具不會接管同名帳號，也不會清空舊資料。

### 公鑰與重跑

- 第一次無法讀取 MySQL 公鑰時，腳本會先詢問是否允許一次 Windows 管理員提示。僅複製公鑰的程序需要提權。確認來自同一實例後才同意，成功後會沿用 `.tmp/s14-seed-public-key.pem`。
- 自訂安裝路徑或更換實例時，先以 Workbench 核對 `SELECT @@server_uuid, @@datadir, @@caching_sha2_password_public_key_path;`。相對路徑以該實例的資料目錄為準。可用 `npm run db:seed:local -- -PublicKeyPath "已確認的公鑰完整路徑"` 指定可讀的公鑰。不要複製私鑰。
- 既有測試資料以固定 ID 沿用。重跑請輸入原本的測試登入密碼，工具會保留舊密碼及已處理的邀請。修改過的工作流程會保留並跳過試跑。先核對現況，不要清庫或重設。
- 匯入前請先確認下列 Email 沒有被其他會員使用。一般開發資料若有同一 Email 的顯示名稱與預期的測試帳號不符，匯入會停止。保留該帳號，改到隔離實例測試。

## 帳號與關聯

下表列出一般開發測試資料首次匯入時的角色。舊庫若已有舊版測試帳號，整組沿用第二欄地址。所有帳號透過一般 Email 和密碼登入，沒有預設密碼或 Google 登入資料。

| 個人開發庫 | 舊版及隔離庫 | 原有資料 | S26 初始身分 |
| --- | --- | --- | --- |
| `alice@test.com` | `s14-seed-alice@example.test` | 測試甲組擁有者 | 團隊、兩個專案及五張白板的擁有者 |
| `bob@test.com` | `s14-seed-bob@example.test` | 甲組編輯者，個人測試白板邀請待接受 | 團隊編輯者，網站專案檢視者，部分白板另有設定 |
| `carol@test.com` | `s14-seed-carol@example.test` | 甲組檢視者，已接受個人測試白板檢視邀請 | 團隊邀請待接受，已能檢視個人分享白板 |
| `dave@test.com` | `s14-seed-dave@example.test` | 測試乙組擁有者 | 已接受網站專案檢視邀請，個人分享白板邀請待接受 |
| `erin@test.com` | `s14-seed-erin@example.test` | 乙組編輯者，甲組邀請待接受 | 網站專案編輯邀請待接受 |

測試甲組（Alpha）有「甲組私人專案」，測試乙組（Beta）有「乙組公開專案」。若要測試[白板分享與申請](../docs/board-sharing.md)，請先完成初始狀態檢查，再用不同瀏覽器設定檔登入。

## S26 十項權限練習

開兩個獨立瀏覽器設定檔，第一個用 Alice 管理權限，第二個依表格切換帳號。先做第 1～9 項，暫時不要接受邀請或修改權限。若清單中看不到白板，可由 Alice 複製白板網址，再由另一個帳號開啟確認。五張 S26 白板起初都是空白的。

| 項目 | 操作 | 預期結果 |
| --- | --- | --- |
| 1．專案單獨降權 | Alice 比對「S26 權限練習」團隊與「S26 網站專案」的 Bob。Bob 開啟「S26 01｜依專案權限」。 | Bob 在團隊可編輯，在這個專案只能看。01 也只能看。 |
| 2．單張白板開放編輯 | Bob 開啟網站專案的「S26 02｜首頁設計」，再回到 01。 | 02 可編輯，01 仍只能看。 |
| 3．移出專案 | Alice 查看「S26 移除練習」成員管理的「已移除」。Bob 嘗試開啟「S26 04｜專案移除」。 | Bob 在已移除名單，無法進入該專案及 04，仍能進網站專案。 |
| 4．移出單張白板 | Alice 開啟「S26 03｜單板移除」的分享設定，查看「已移除」。Bob 嘗試開啟 03。 | Bob 無法進 03，01 與 02 的權限不變。 |
| 5．從團隊外加入專案 | Dave 查看「S26 網站專案」及其三張白板。 | Dave 已接受專案邀請，可檢視 01～03，沒有加入 S26 團隊，也無法進入「S26 移除練習」。 |
| 6．專案邀請尚未接受 | Erin 在團隊頁查看「收到的專案邀請」，再開啟 01 的網址。 | 可看到網站專案的編輯者邀請，接受前無法進入 01。 |
| 7．個人白板分享 | Alice 從個人白板清單開啟「S26 05｜個人分享」，比對清單和白板內的分享名單。 | 兩個入口的名單一致。Bob 可編輯，Carol 只能看。05 不屬於任何團隊或專案。 |
| 8．三層待接受邀請 | Alice 分別在團隊、網站專案、05 查看「待接受邀請」。受邀者各自查看站內通知。 | Carol 待加入團隊，Erin 待加入專案，Dave 待加入 05。三筆邀請均永久有效，接受前不會取得對應權限。 |
| 9．檢視者禁止下載 | Bob 比對 01 與 02 的匯出操作，Carol 檢查 05。 | Bob 不能下載 01，可匯出 02。Carol 不能下載 05。限制涵蓋白板 JSON 與本機備份。 |
| 10．恢復沿用上層權限 | Alice 在 03 的「已移除」找到 Bob，按「⋯」選「恢復沿用上層權限」。再到「S26 移除練習」成員管理的「已移除」，為 Bob 選「恢復沿用團隊權限」並確認。 | Bob 再開 03 時是專案檢視者，再開 04 時是團隊編輯者。 |

第 10 項會變更資料。做完後也可以讓 Erin 接受網站專案邀請，確認她能編輯專案內的白板，仍無法進入「S26 移除練習」。若要再試一次移除與恢復，由 Alice 在對應名單中選「⋯」→「移除成員」，確認後立即生效。

開發者可在已安裝 MySQL 8.4 測試工具的 PowerShell 執行以下回歸測試。測試會自行建立臨時實例，驗證下載限制、確認邀請、恢復權限及再次匯入，無須提供個人開發庫的密碼。

```powershell
$env:S26_SEED_MYSQL_TEST = '1'
node --test apps/api/test/s26Seed.mysql.test.js
Remove-Item Env:S26_SEED_MYSQL_TEST
```

## 自訂埠與隔離驗收

這一節供需要手動指定目標的人使用。請另開乾淨的終端，在已核對的 MySQL 8.4 實例準備好 S14 修訂 017，再按下表在本機工作階段設定變數。不要把密碼貼到指令歷史、文件或 Git。

| 設定 | 用途 |
| --- | --- |
| `MYSQL_SEED_TARGET=local-dev` | 只供本人個人開發庫，禁用 `db:seed:reset`。 |
| `MYSQL_SEED_ISOLATED=YES` | 僅限可拋棄的獨立實例，必須未設定 `MYSQL_SEED_TARGET`，不可用 3306。與上一列二選一。 |
| `MYSQL_SEED_HOST`、`MYSQL_SEED_PORT`、`MYSQL_SEED_DATABASE` | 固定 `127.0.0.1`、實際連線埠（1025～65535）、`overdrive`。 |
| `MYSQL_SEED_SERVER_UUID`、`MYSQL_SEED_SERVER_PUBLIC_KEY_PATH` | 已核對的完整 UUID、同一實例的公鑰路徑。 |
| `MYSQL_SEED_USER`、`MYSQL_SEED_PASSWORD`、`SEED_TEST_PASSWORD` | MySQL 帳號、MySQL 密碼及測試會員密碼。密碼透過本機秘密管理工具或隱藏輸入提供。 |

確認後執行 `npm run db:seed`，成功再執行 `npm run db:seed:check`，完成後關閉該終端。檢查包含結構、外鍵數、帳號與白板數、部分權限和範例工作流程。有提供測試密碼時另驗證 Alice 登入。`db:seed:reset` 有刪除及級聯影響，只能用於可拋棄的隔離庫，不能用來修復個人開發庫。

## 白板與資料表對照

一般開發資料的白板 ID 都以 `board-1766000000000-s14seed` 開頭。原五張的尾碼依序為 `personal`、`teamopen`、`teamrestricted`、`projectprivate`、`otherteam`。S26 五張的尾碼依序為 `s2601`、`s2602`、`s2603`、`s2604`、`s2605`。例如 05 的完整 ID 是 `board-1766000000000-s14seeds2605`。

會員 ID 由註冊函式產生。白板記錄建立者 `created_by_user_id`，歸屬則由 `owner_user_id`、`direct_team_id`、`project_id` 三者擇一。只有團隊與專案白板有 `access_mode`。

## 34 張表配置

下表只計算**全新空庫選 1 匯入一般開發測試資料時的預期新增筆數**。Demo 資料另計。`schema_migrations` 由正式初始化 SQL 管理。其餘標記 0 的表由實際 API、WebSocket 或付款測試建立，避免直接寫入與商業流程不一致的資料。

| 資料表 | Seed 新增 | 用途／關鍵關聯 |
|---|---:|---|
| `notifications` | 3 | S26 團隊、專案、個人白板各一筆待接受邀請的站內通知 |
| `board_access_requests` | 0 | 由登入會員送出申請，不預先授權 |
| `user_accounts` | 5 | 五位測試會員，Email 唯一，密碼由註冊函式雜湊 |
| `account_sessions` | 0 | 登入 API 建立有效 Session；登出刪除，逾期由服務邏輯判定 |
| `account_login_verifications` | 0 | 僅真實 Google OAuth＋SMTP 流程產生；不能把虛構 Google 帳號當成可登入帳號 |
| `account_password_resets` | 0 | 密碼重設請求流程產生權杖雜湊；Seed 不直接插入 |
| `account_password_reset_quotas` | 0 | 由密碼重設流程管理，匯入測試資料時不建立配額紀錄 |
| `members` | 0 | 舊相容會員資料；不為 Seed 建立不必要映射 |
| `teams` | 3 | Alice 擁有甲組與 S26 團隊，Dave 擁有乙組 |
| `team_members` | 7 | 原有 5 筆，另有 S26 的 Alice 與 Bob |
| `team_invitations` | 2 | Erin 待加入甲組，Carol 待加入 S26 團隊 |
| `projects` | 4 | 甲組私人專案、乙組公開專案及 S26 的兩個沿用團隊權限的專案 |
| `project_members` | 6 | 原有 3 筆，另有網站專案 Bob 與 Dave 的角色、移除練習中 Bob 的排除紀錄 |
| `project_invitations` | 2 | Dave 已接受，Erin 待接受，均屬 S26 網站專案 |
| `boards` | 10 | 原有 5 張，另有 S26 的 4 張專案白板與 1 張個人白板 |
| `board_modules` | 10 | 每張白板有一個 canvas 模組 |
| `workflows` | 10 | 每張白板有一個 workflow 模組。Alice 原有的「個人測試白板」含 Manual Trigger → Set → Output 多筆輸入流程 |
| `board_yjs_snapshots` | 10 | 每張白板各有一份初始 Yjs 快照與狀態向量 |
| `board_yjs_updates` | 0 | 真實 Yjs 編輯後產生；`update_hash` 必須對應真實更新 |
| `orders` | 0 | 只透過隔離環境的訂單 API／金流測試建立 |
| `order_items` | 0 | 跟隨訂單 API；不得單獨插入不一致明細 |
| `payment_attempts` | 0 | 由付款測試建立；不可呼叫正式金流 |
| `payment_notifications` | 0 | 由隔離測試的已驗證 callback 建立 |
| `payment_jobs` | 0 | 跟隨通知處理流程建立；不得讓正式 Worker 處理假事件 |
| `schema_migrations` | 0 | 初始化 SQL 自行記錄版本；Seed 不碰校驗值 |
| `board_invitations` | 5 | 原個人白板 2 筆。S26 05 的 Bob、Carol 已接受，Dave 待接受 |
| `board_members` | 3 | 原個人白板 Carol 可檢視。S26 05 的 Bob 可編輯、Carol 可檢視 |
| `board_member_rules` | 4 | 甲組指定成員白板 2 筆。S26 02 允許 Bob 編輯，03 排除 Bob |
| `audit_logs` | 0 | 透過 API 操作時自動產生，Seed 不偽造稽核行為 |
| `event_outbox` | 0 | 隨 Audit Log 的服務流程產生，Seed 不偽造投遞事件 |
| `board_favorites` | 2 | Alice 收藏個人白板，Bob 收藏開放團隊白板 |
| `comments` | 0 | 由編輯器的 Yjs 留言及投影流程建立；Seed 不直接插入不同步的 SQL 留言 |
| `comment_notifications` | 0 | 由留言操作及權限檢查產生，Seed 不直接派送通知 |
| `board_comment_projection_state` | 10 | 每張白板的初始空留言投影收據，新增留言後由正式 Yjs 流程更新 |

## 權限與操作驗證

以下保留原有五張白板的驗證步驟。新增的五張請看 [S26 十項權限練習](#s26-十項權限練習)。

| 白板 | Alice | Bob | Carol | Dave | Erin | 預期結果 |
|---|---|---|---|---|---|---|
| 個人測試白板（personal） | 擁有者 | 待接受邀請 | 已接受檢視者 | 無 | 無 | Bob 接受前不得編輯，Carol 只讀 |
| 甲組開放白板（team-open） | 擁有者 | 團隊編輯者 | 團隊檢視者 | 無 | 無 | 甲組成員依角色存取 |
| 甲組指定成員白板（team-restricted） | 擁有者 | 指定編輯者 | 指定檢視者 | 無 | 無 | 其他甲組成員須明確規則 |
| 私人專案白板（project-private） | 擁有者 | 專案編輯者，受白板存取模式限制 | 未受私人專案授權 | 無 | 無 | 私人專案資格與白板指定成員規則分別核對 |
| 乙組測試白板（other-team） | 無 | 無 | 無 | 擁有者 | 乙組編輯者 | 甲組成員不可跨團隊讀取 |

1. Alice、Bob 在獨立瀏覽器登入，開啟 `team-open`；Alice 新增／移動節點，Bob 應收到即時更新。刷新後節點仍應存在。此項須實際觀察 WebSocket 與 Yjs 保存結果。
2. Carol 開啟 `team-restricted`：可閱讀，不得修改節點、儲存變更或執行工作流程。Dave／Erin 開啟 Alpha 白板應拒絕；Beta 白板反向驗證。
3. Bob 在白板邀請收件匣接受「個人測試白板」邀請前後，分別驗證拒絕／允許編輯；Carol 的檢視權限保持不變。撤銷後應立即失去存取權。
4. Alice 開啟「個人測試白板」，執行持久化的 Manual Trigger → Set → Output 流程：輸入 `{value:3}`、`{value:7}`，預期兩筆輸出分別含 `copied:3`、`copied:7`。刷新後重新開啟，檢查節點及資料仍在。
5. 測試重命名、匯出、匯入與刪除時，先以 UI 建立**額外**測試白板，不要刪除固定 Seed 白板；驗證清單、保存與重新載入。
6. Alice 取消／重新加入「個人測試白板」收藏。在編輯器以 Alice／Carol 新增留言與回覆，重新整理後核對內容及 `comments` 投影。選項 1 的一般白板沒有預設留言。選項 2 的 Demo 白板在首次建立時會同時保存 Yjs 留言及對應的 SQL 投影，不補發歷史通知。

### 九種節點與邊界情境

選項 1 在「個人測試白板」上預先建立三種節點。以下是用該白板複製為額外測試白板後，在既有編輯器逐一替換／插入節點的**人工操作計畫**。九種節點的自動化契約由 `apps/worker/test/workflow-node-regression.test.js` 覆蓋。HTTP Request 只能呼叫隔離環境允許的測試端點，不能把外部正式 API Key 放進資料。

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

跨節點 Expression 可在第二個 Set 節點使用 `{{$node["set"].item.json.copied}}`，預期依相同 item 對應 3、7；不要讓不相干節點的資料補位。Pin／Unpin、INPUT／OUTPUT 多批次、Data Viewer 的 Schema／Table／JSON、零筆與執行錯誤均須由真實編輯器或既有 Worker 測試驗證。選項 1 不會為這些操作預先建立其他流程。

Email 驗證的有效、過期、錯誤次數超限情境屬 Google OAuth＋SMTP 驗證流程。此 Seed 不建立虛構 Google `sub` 或偽造有效驗證碼；須以隔離的 OAuth／SMTP 測試替身或現有 API 自動化測試驗證。密碼登入帳號不應被描述成「已完成 Google Email 驗證」。有效 Session 由上述帳號登入產生；過期／撤銷應在隔離測試中驗證，不能將 Seed SQL 的任意 token 當成有效 Cookie。

一般開發資料的訂單、付款成功／失敗／待付款、金流通知與工作，以及 Audit Log／Event Outbox，應由既有隔離 API／Worker 整合測試產生及核對。請勿在可對外付款的環境執行這些操作。訪客體驗用的範例白板由 Node.js 記憶體房間及 IndexedDB 處理。選項 **2** 和 **3** 建立的 28 張 Demo 會員白板會保存在 MySQL。Demo 另會建立站內分享通知，電商資料使用流程內的固定範例或[星選商城](demo-guide.md#星選商城)送出的測試訂單，不會寫入真實訂單或付款紀錄。匯入不會啟用排程、Webhook 或連線至 Discord。

## 故障排除

若看到 `401 !== 200`（舊版提示）或「既有測試帳號密碼不符」，代表輸入的密碼未通過既有測試帳號驗證。重跑需使用原本的測試登入密碼，不是另設新密碼，也不是 MySQL 密碼。新版在新增資料前檢查所有既有測試帳號；舊版可能已提交資料才驗證失敗，不要清庫或重設。忘記原密碼時，使用網站既有密碼重設流程，或另開隔離測試庫。

若 UUID、Schema Contract 或實際結構不符，立即停止，核對目標及[版本狀態](../docs/DATABASE_MIGRATION_GUIDE.md#檢查與更新個人開發庫)。若隔離庫重設遇到外鍵錯誤，先檢查相依資料，禁止停用外鍵檢查強制刪除。

<details>
<summary>歷史驗收紀錄（早期 28 表版本，不適用於現行版本）</summary>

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
