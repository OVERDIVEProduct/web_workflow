# OVERDRIVE S14 資料庫架構與操作

**MySQL 8.4 · V4.2-S14 修訂 017 · 34 張表 · 260 個欄位 · 54 個外鍵**。組員請先依[資料庫操作手冊](DATABASE_MIGRATION_GUIDE.md)選擇全新安裝或更新既有資料。此頁說明架構與版本辨識，部署驗收另計。

## 架構

| 依據 | 用途 |
| --- | --- |
| [Schema Contract](../mysql/internal/schema/s14-contract.json) | 定義目前目標結構。API 與執行服務共用[契約檢查](../apps/api/src/schemaContract.js)。 |
| [Migration 清單](../mysql/internal/migrations.json) | `migrations` 記錄各 SQL 檔案的身分與依賴。`localUpgrades` 登記支援的 S14 來源及變更。 |
| `schema_migrations` | 每個資料庫僅一列，記錄 `version`、契約 `checksum` 與 `applied_at`。修訂 013～017 的版本字串同為 `V4.2-S14`，工具另核對完整校驗碼與實際結構。 |
| [初始化 SQL](../mysql/S14_全新資料庫初始化.sql) | 依目前契約產生，直接安裝完整 017。全新庫不需再逐檔執行 013～017。 |

S14 使用 `boards.access_mode` 儲存團隊白板存取模式。七張已退場的匿名／訪客表為 `anonymous_sessions`、`board_guest_invites`、`board_guest_grants`、`board_access_settings`、`board_allowed_members`、`board_member_permissions` 及 `board_team_guest_invitations`。

## 既有 S14 個人開發庫

先用 `npm run db:status:local` 唯讀檢查。下表列出每個來源的**下一步**，同一次 `npm run db:update` 會依計畫逐版完成。不可只憑表數或 014 編號選擇 SQL。

| 來源 | 異動 | 結果 |
|---|---|---|
| S14 密碼重設版，29 表 | 013 新增 `comment_notifications`，保留舊留言與 Yjs 歷史 | 30 表，再套用 014 |
| S14 留言通知版，30 表 | 014 新增 `user_accounts.onboarding_stage` | 30 表，再套用 015 |
| S14 新手導覽版，30 表 | 015 新增 `notifications` 和 `board_access_requests` | 32 表 |
| 舊 S22 014，32 表 | 只補新手導覽欄位並核對版本 | 保留分享及通知資料 |
| S14 修訂 015，32 表 | 016 新增重設配額與寄送狀態 | 33 表 |
| S14 修訂 016，33 表 | 017 新增專案邀請 | 34 表 |
| S14 修訂 017，34 表 | 僅驗證 | 無需變更 |

### 013～015 如何保留資料

- [013 留言通知](comment-notifications.md) 的 `comment_notifications` 以白板、留言、更新序號、事件類型與收件者去重。保留既有留言及 Yjs 資料，不補發歷史事件。
- [014 新手導覽](onboarding.md) 增加可空的 `user_accounts.onboarding_stage`。舊帳號保留 NULL，已有進度者在升級到 015 時保留原值。`google_verified_at` 及 `account_login_verifications` 保留。
- [015 白板分享](board-sharing.md) 的 `notifications` 以 `recipient_id + event_kind + event_key` 去重。`resource_id` 可指向不同資源，開啟時須重查存取權限。
- `board_access_requests` 以 `board_id + user_id + pending_slot` 唯一。待審時 `pending_slot` 為 1，結案後為 NULL，允許保留多筆歷史。刪除白板或申請人時外鍵會級聯刪除申請，`reviewer_id` 僅記錄審核者，未設外鍵。

## 初始化與限制

- Windows 全新空庫依[初始化步驟](DATABASE_MIGRATION_GUIDE.md#全新安裝)在 Workbench 執行全新 SQL。檔案固定建立或選用 `overdrive`，不會把舊庫升級。
- 28 表、未知版本、未登記的部分升級及 S13 或更早的資料庫，均須先保存現況並由維護者審核。只有導覽欄位已完整建立且舊版本紀錄可確定的中斷狀態，工具才會明示「僅補登版本」。
- 帶 `--target` 的 `db:setup`、`db:init`、`db:backup`、`db:verify`、`db:update` 是[隔離工具](../mysql/internal/README.md#隔離工具)。組員更新個人庫時不加 `--target`。

## 歷史檔案與版本管理

S04～S13 的舊契約與安裝器已退場，歷史內容可從 Git 追溯。保留已發布的 SQL、註解、ID 及校驗碼，不重播歷史 Migration 或其他手寫 SQL。新增修訂依[版本登記規格](../mysql/internal/README.md)維護契約、清單及本頁 ERD，再執行 `npm run db:generate` 產生全新 SQL。`npm run db:check` 核對這些專案檔案，不連線個人庫。

## S14 實體關聯

每條線由父表指向子表。父表端 `||` 代表必填，`|o` 代表可空。子表端 `o|` 代表至多一筆，`o{` 代表可有多筆。以白板為例，每張白板至多一份 Yjs 快照，可有多筆更新。白板的個人、直接團隊、專案三種歸屬欄位各自可空，另由約束限制歸屬組合。

```mermaid
erDiagram
  user_accounts
  account_sessions
  account_login_verifications
  account_password_resets
  account_password_reset_quotas
  members
  teams
  team_members
  team_invitations
  projects
  project_members
  project_invitations
  boards
  board_modules
  workflows
  board_yjs_snapshots
  board_yjs_updates
  orders
  order_items
  payment_attempts
  payment_notifications
  payment_jobs
  schema_migrations
  board_invitations
  board_members
  board_member_rules
  audit_logs
  event_outbox
  board_favorites
  comments
  board_comment_projection_state
  comment_notifications
  notifications
  board_access_requests
  user_accounts ||--o{ account_sessions : fk_account_sessions_user
  user_accounts ||--o{ account_login_verifications : fk_login_verifications_user
  user_accounts ||--o{ account_password_resets : fk_password_resets_user
  user_accounts ||--o{ teams : fk_teams_owner_user
  teams ||--o{ team_members : fk_team_members_team
  user_accounts ||--o{ team_members : fk_team_members_user
  teams ||--o{ team_invitations : fk_team_invite_team
  user_accounts ||--o{ team_invitations : fk_team_invite_sender
  user_accounts |o--o{ team_invitations : fk_team_invite_recipient
  teams ||--o{ projects : fk_projects_team
  user_accounts |o--o{ projects : fk_projects_owner
  projects ||--o{ project_members : fk_project_members_project
  user_accounts ||--o{ project_members : fk_project_members_user
  projects ||--o{ project_invitations : fk_project_invitation_project
  user_accounts ||--o{ project_invitations : fk_project_invitation_recipient
  user_accounts ||--o{ project_invitations : fk_project_invitation_sender
  user_accounts ||--o{ boards : fk_boards_creator
  user_accounts |o--o{ boards : fk_boards_owner
  teams |o--o{ boards : fk_boards_direct_team
  projects |o--o{ boards : fk_boards_project
  boards ||--o{ board_modules : fk_board_modules_board
  user_accounts |o--o{ board_modules : fk_board_modules_updated_by
  boards |o--o| workflows : fk_workflows_board
  user_accounts |o--o{ workflows : fk_workflows_updated_by
  user_accounts |o--o{ workflows : fk_workflows_owner
  boards ||--o| board_yjs_snapshots : fk_board_yjs_snapshots_board
  boards ||--o{ board_yjs_updates : fk_board_yjs_updates_board
  user_accounts ||--o{ orders : fk_orders_account
  orders ||--o| order_items : fk_items_order
  orders ||--o{ payment_attempts : fk_attempt_order
  payment_attempts ||--o{ payment_notifications : fk_notification_attempt
  payment_attempts ||--o| payment_jobs : fk_job_attempt
  boards ||--o{ board_invitations : fk_board_invitation_board
  user_accounts ||--o{ board_invitations : fk_board_invitation_recipient
  user_accounts |o--o{ board_invitations : fk_board_invitation_sender
  boards ||--o{ board_members : fk_board_member_board
  user_accounts ||--o{ board_members : fk_board_member_user
  board_invitations ||--o| board_members : fk_board_member_invite
  boards ||--o{ board_member_rules : fk_board_rule_board
  user_accounts ||--o{ board_member_rules : fk_board_rule_user
  user_accounts |o--o{ audit_logs : fk_audit_actor
  audit_logs ||--o| event_outbox : fk_outbox_audit
  boards ||--o{ board_favorites : fk_board_favorites_board
  user_accounts ||--o{ board_favorites : fk_board_favorites_user
  boards ||--o{ comments : fk_comments_board
  comments |o--o{ comments : fk_comments_v004_thread_root
  user_accounts |o--o{ comments : fk_comments_v004_user_account
  boards ||--o| board_comment_projection_state : fk_comment_projection_state_board
  comments ||--o{ comment_notifications : fk_notice_message
  user_accounts ||--o{ comment_notifications : fk_notice_actor
  user_accounts ||--o{ comment_notifications : fk_notice_recipient
  user_accounts ||--o{ notifications : fk_notifications_user
  boards ||--o{ board_access_requests : fk_request_board
  user_accounts ||--o{ board_access_requests : fk_request_user
```

| 資料表 | 主鍵 | 外鍵數 |
| --- | --- | ---: |
| user_accounts | id | 0 |
| account_sessions | token_hash | 1 |
| account_login_verifications | id | 1 |
| account_password_resets | id | 1 |
| account_password_reset_quotas | scope, subject_hash | 0 |
| members | id | 0 |
| teams | id | 1 |
| team_members | team_id, email | 2 |
| team_invitations | id | 3 |
| projects | id | 2 |
| project_members | project_id, user_id | 2 |
| project_invitations | id | 3 |
| boards | id | 4 |
| board_modules | board_id, module_type | 2 |
| workflows | id | 3 |
| board_yjs_snapshots | board_id | 1 |
| board_yjs_updates | update_seq | 1 |
| orders | id | 1 |
| order_items | order_id | 1 |
| payment_attempts | id | 1 |
| payment_notifications | id | 1 |
| payment_jobs | attempt_id | 1 |
| schema_migrations | version | 0 |
| board_invitations | id | 3 |
| board_members | board_id, user_id | 3 |
| board_member_rules | board_id, user_id | 2 |
| audit_logs | id | 1 |
| event_outbox | audit_id | 1 |
| board_favorites | user_account_id, board_id | 2 |
| comments | board_id, comment_id | 3 |
| board_comment_projection_state | board_id | 1 |
| comment_notifications | id | 3 |
| notifications | id | 1 |
| board_access_requests | id | 2 |

## 資料表用途與欄位字典

| 類別 | 資料表 | 用途 |
| --- | --- | --- |
| 帳號與工作階段 | `user_accounts`、`account_sessions`、`account_login_verifications`、`account_password_resets`、`account_password_reset_quotas`、`members` | 註冊資料、登入憑證雜湊、驗證、密碼重設權杖、重設配額與既有會員相容欄位 |
| 團隊與專案 | `teams`、`team_members`、`team_invitations`、`projects`、`project_members`、`project_invitations` | 成員角色、邀請與專案歸屬 |
| 白板與協作 | `boards`、`board_modules`、`workflows`、`board_yjs_snapshots`、`board_yjs_updates` | 白板歸屬、畫布內容、工作流程及正式 Yjs 保存 |
| 通知與申請 | `comment_notifications`、`notifications`、`board_access_requests` | 留言與分享事件各自保存，讀取時合併並重查權限 |
| 分享與權限 | `board_invitations`、`board_members`、`board_member_rules` | 正式會員邀請、白板授權與指定成員規則；團隊模式在 `boards.access_mode` |
| 交易 | `orders`、`order_items`、`payment_attempts`、`payment_notifications`、`payment_jobs` | 訂單、付款嘗試、通知及處理工作 |
| 稽核與事件 | `audit_logs`、`event_outbox`、`schema_migrations` | 操作紀錄、事件傳遞與資料庫版本 Ledger |
| 互動 | `board_favorites`、`comments`、`board_comment_projection_state` | 收藏、留言及留言投影狀態 |

完整 **260 欄**的名稱、資料型別、可空值、預設值、字元排序規則與來源 DDL，以 [`mysql/internal/schema/s14-contract.json`](../mysql/internal/schema/s14-contract.json) 的每張表 `columns` 欄位為準；同一檔案也列出主鍵、索引與 **54 個外鍵約束**。本頁 ERD 應與該契約一起閱讀，執行 `npm run db:check` 可檢查一致性。七張舊匿名／訪客表只可出現在歷史 Migration 或退場說明中，S14 全新 SQL 不會建立。

## 帳號、備份與還原

個人開發庫使用[更新工具的備份與復原步驟](DATABASE_MIGRATION_GUIDE.md#備份與失敗復原)。下列指令只處理 Docker Compose 的資料。

Docker Compose 使用 `overdrive_app` 存取 `overdrive`，其密碼來自不進 Git 的 `infra/secrets/mysql-app.txt`；root 密碼由 `infra/secrets/mysql-root.txt` 提供，僅用於初始化與維護。應用程式、Execution API 不使用 root 帳號。只為指定的 `overdrive` schema 授權，不把密碼寫入 `VITE_` 前綴的前端環境變數。

備份以 `powershell -ExecutionPolicy Bypass -File infra/backup.ps1` 執行，產物位於 `infra/backups/<UTC 時間>/`，含 MySQL SQL 與獨立 Collaboration 資料卷封存。還原應先使用新的 Compose 專案名稱與獨立連接埠演練，核對同版 S14 結構與資料後才考慮正式還原；詳見 [`infra/README.md`](../infra/README.md#備份和還原)。不得將舊版備份直接覆寫 S14 庫，也不得用刪除資料卷處理版本不符。

## 016 密碼重設防濫用

所有已支援來源再依序升級到 016。新增獨立 `account_password_reset_quotas`（複合主鍵 `scope + subject_hash`，無帳號外鍵，讓不存在的 Email 也能計次），並在 `account_password_resets` 新增可空的 `delivery_status`、`delivery_updated_at`。舊 token 雜湊、到期及使用狀態不變；NULL 代表舊資料，不能推定寄送成功。共 33 表、248 欄、51 外鍵。詳細政策、資料影響及復原見[密碼重設防濫用](password-reset-protection.md)。

## 017 專案邀請

新增 `project_invitations`，記錄已註冊會員的專案 Email 邀請、期限及接受／拒絕／撤銷狀態。`project_id + invited_user_id + pending_slot` 保證同一專案同一會員只有一筆待接受邀請；完成後清除 `pending_slot` 並保留歷史。接受時才在同一交易寫入 `project_members`，停用或移除專案權限時須撤銷未接受邀請。舊有專案、成員、白板及 Yjs 資料不回填或刪除。以現有 `project_members.role='blocked'` 與 `board_member_rules.is_allowed=0,role_override='blocked'` 表達個別排除，不更改既有欄位或約束。新增後共 34 表、260 欄、54 外鍵。
