# OVERDRIVE 資料庫架構與操作

本文件統一說明目前主線的 **S13** 資料庫架構、部署入口、版本管理及操作程序。正式資料庫異動以 Schema Contract、Migration 清單和兩份帶版號 SQL 為準；歷史階段的驗收紀錄不屬於部署依賴。本文件的 ERD 與資料表清單也以 S13 為準。

| 主題 | 本文件位置 |
| --- | --- |
| 初始化、升級及開發指令 | [操作與升級](#操作與升級) |
| 備份、還原與停止條件 | [操作與升級](#操作與升級)、[支援範圍及停止條件](#支援範圍及停止條件) |
| Contract、Migration 與資料夾用途 | [內部契約與 Migration 管理](#內部契約與-migration-管理) |
| 實體關聯與逐表外鍵 | [S13 實體關聯](#s13-實體關聯) |

### 資料表分類

| 類別 | 資料表 | 數量 |
| --- | --- | ---: |
| 帳號與工作階段 | `user_accounts`、`account_sessions`、`account_login_verifications`、`members` | 4 |
| 團隊與專案 | `teams`、`team_members`、`team_invitations`、`projects`、`project_members` | 5 |
| 白板與協作 | `boards`、`board_modules`、`workflows`、`board_yjs_snapshots`、`board_yjs_updates` | 5 |
| 匿名與訪客相容 | `anonymous_sessions`、`board_guest_invites`、`board_guest_grants`、`board_access_settings`、`board_allowed_members`、`board_member_permissions`、`board_team_guest_invitations` | 7 |
| 訂單與付款 | `orders`、`order_items`、`payment_attempts`、`payment_notifications`、`payment_jobs` | 5 |
| 正式會員分享與權限 | `board_invitations`、`board_members`、`board_member_rules` | 3 |
| 稽核與版本 | `audit_logs`、`event_outbox`、`schema_migrations` | 3 |
| 收藏與留言 | `board_favorites`、`comments`、`board_comment_projection_state` | 3 |

合計 **35 張表、243 個欄位、51 個外鍵**。上表是目前 S13 結構；七張匿名與訪客相容表仍屬本階段現行架構，未在此階段退場。

## 操作與升級

S13 為 35 張表、243 欄、51 個外鍵。Schema Contract、ERD、生成 SQL 與驗證用同一個版本。正式 SQL 位於 mysql/，全新庫用 OVERDRIVE_V4.2_S13_全新資料庫初始化.sql；有效 S09 Ledger 的既有庫用 OVERDRIVE_V4.2_S13_既有資料庫版本升級.sql。SQL 使用資料庫名稱 overdrive，須由支援 DELIMITER 的 mysql 用戶端執行，禁止以 --force 忽略錯誤。Compose 新資料卷使用同一份正式初始化 SQL。舊資料卷不會自動重跑。

npm 指令使用現有 mysql2、環境設定與 Schema Contract，以 127.0.0.1 和非 3306 專用測試埠為限。以 MYSQL_DATABASE 指定目標名稱，並在每個 DB 連線指令使用相同的 --target。需 MySQL 8.4。備份另需可用的 mysqldump 和 TLS，若未加入 PATH，可設定 OVERDRIVE_MYSQLDUMP 為執行檔完整路徑。MYSQL_PASSWORD_FILE 與環境密碼的優先順序沿用應用設定。備份、證據及日誌不可放進 Git checkout。

| 指令 | 行為 |
| --- | --- |
| npm run db:generate | 產生兩份正式 SQL，並同步內部舊安裝器。 |
| npm run db:check | 工作區一致性檢查；加 -- --target=名稱可取得無寫入的差異計畫。 |
| npm run db:setup | 預設只辨識狀態及列出計畫。有確認的 --apply、--confirm 與 --writers-stopped 才能執行。 |
| npm run db:init | 僅執行空庫初始化及有原日誌的空庫續跑，重跑 S13 會驗證後結束。 |
| npm run db:update | 執行有效 S09 升級、經操作人確認的無 Ledger S09 採納，或可安全修復的 S13 結構。 |
| npm run db:backup | 輸出備份與收據，要求手動確認目標並停寫。從未成功完整寫出備份的收據不可用於升級。 |
| npm run db:verify | 驗證 S13 Schema／Ledger。指定 --backup 與 --restore 則驗證備份已在另一個 overdrive_restore_* 資料庫還原。 |

取得計畫與初始化範例（先填入實際隔離埠和帳號設定）：

```powershell
$env:MYSQL_HOST = '127.0.0.1'
$env:MYSQL_PORT = '43944'
$env:MYSQL_DATABASE = 'overdrive'
$journal = Join-Path $env:TEMP 'overdrive-new-install.json'
npm run db:setup -- --target=overdrive
$planId = Read-Host "貼上 JSON 計畫的 id"
npm run db:init -- --target=overdrive --confirm=overdrive --writers-stopped "--journal=$journal" "--apply=$planId"
npm run db:verify -- --target=overdrive
```

請輸入實際 JSON 的 id。日誌路徑必須是未使用的本機檔名。初始化出錯時維持停寫、保留實例與日誌，以同一個 --journal 重新產生計畫。只有在 UUID、埠、目標、契約相符、已建立表定義符合 S13 且沒有業務資料時才可續跑。出錯的舊庫升級若已有部分新增表，重新確認 S09 Ledger 和結構並產生新備份及計畫，再以非破壞性的 S13 步驟續跑。

既有庫操作範例：

```powershell
$dump = Join-Path $env:TEMP 'overdrive-before-s13.sql'
npm run db:backup -- --target=overdrive --confirm=overdrive --writers-stopped "--output=$dump"
# 使用 mysql 用戶端將此備份載入另一個全新 overdrive_restore_s13 資料庫。
# 獨立還原庫需在同一隔離實例，且資料庫預設 charset/collation 使用原庫設定。
npm run db:verify -- --target=overdrive "--backup=$dump" --restore=overdrive_restore_s13
npm run db:setup -- --target=overdrive
npm run db:update -- --target=overdrive --confirm=overdrive --writers-stopped "--backup=$dump" "--apply=$planId"
npm run db:verify -- --target=overdrive
```

還原指令在 mysql 用戶端使用 CREATE DATABASE 與 USE 選擇**全新**且唯一的還原庫，接著以 SOURCE 讀取備份全路徑。禁止對原庫執行 SOURCE 還原。備份須使用 UTF-8；工具以十六進位完整保存二進位欄位並核對來源／還原的表定義、Ledger 與資料列。保護備份與收據的讀取權限，勿以手工編輯收據取代還原證明。備份與還原後保持停寫；執行時會再次核對完整備份檔雜湊、目標 UUID、Schema 和資料列。目標、資料、結構或計畫變動均應重新審查及備份。不要讓應用寫入者在維護鎖之外繼續運作。

## 支援範圍及停止條件

- 有效 S09：只補缺少的 S13 表並驗證既有 S13 擴充，保留 Ledger。結構恰符 S09 但無 Ledger：在已有還原證據及確認其來源後可採納，紀錄 S09，再升至 S13。重跑 S13 只驗證。
- 已登錄 S13 缺失可空的 projects.description：其他欄位及約束全部相符且無專案觸發器時，只補可空的描述欄位。既有的描述值無法由工具重建。已登錄版本若缺業務表、必填欄或 FK，可能代表資料遺失，停止並提供差異，先查證及還原。
- S04–S08、舊留言形狀或未知版本：列出辨識結果或不相容差異，依既有 Migration 與資料來源紀錄處理映射及留言作者身分。不得自行補造會員歸屬、訂單或授權。部分無 Ledger 且來源未知的資料庫不自動標記。
- 請避免混跑手動 SQL 與 npm。兩者使用同一個 overdrive:schema advisory lock；升級途中斷線或失敗時 MySQL 不保證 DDL 回滾。手動執行遺留同名例程時先查證失敗原因，必要時由管理者在副本上還原；工具不自動刪除任何既有物件。
- 備份工具是給可停寫的小型開發／驗收實例。程序有記憶體及時間上限；大庫使用團隊核准的備份流程。請勿用測試命令寫正式 MySQL。

## 內部契約與 Migration 管理

正式部署從 `mysql/` 的兩份 S13 帶版號 SQL 進入。`mysql/internal/schema/` 保存 S04–S09 契約及 S13 白板表；`mysql/internal/migrations.json` 記錄 Migration 的路徑、依賴與校驗碼。`mysql/internal/legacy/` 的白板安裝器供早期升級和留言測試；`mysql/internal/candidates/` 的 access-mode 案仍有隔離驗收依賴，不是正式部署入口。`mysql/development/` 僅供指定的開發情境，`mysql/tests/` 放隔離資料庫測試。`mysql/migrations/` 的 SQL 與相鄰說明保留各版本原始用途，不可直接當成 S13 全新安裝順序。根目錄其他原作者 SQL 仍供歷史驗證或個別功能參考，沒有被兩份 S13 正式入口取代為可任意刪除的檔案。

## Migration 版本管理

migrations.json 是固定的稽核清單。每筆有完整相對路徑、全域唯一 ID、相依 ID 及 SHA-256（僅正規化 CRLF 為 LF）。清單按相依順序排列，同號的 007／008 不衝突；例如 main.board.comments 和 v42.s05.team-member-identity 是不同分支軌跡，並非前後相替。舊 Migration 仍由對應版本的 runner 以完整檔名執行；不要把本清單全數當成新庫安裝命令。

現有服役的 schema_migrations 仍存版本、契約校驗碼與時間。清單的資料檔校驗碼不寫入既有 Ledger。S13 不重編任何已使用的檔案，也不改寫 S04–S09 的資料轉換。新增相依結構時，新增獨立 Migration 與契約版本，更新清單、產生器、ERD 和納管測試。

原作者的 mysql/migrations、mysql/development、mysql/tests 與 mysql 根目錄的舊安裝、金流與帳號 SQL 保留原路徑。請先確認檔案所有權與依賴再遷移這些路徑；它們不是當前正式入口。有業務查核歷史的文件不搬運內容，只同步必要的路徑引用。

## S13 實體關聯

以下列出 Schema Contract 中所有資料表及外鍵。實線代表外鍵，唯一索引決定子表對同一父列至多一筆或可有多筆。選填的外鍵允許無對應列。

```mermaid
erDiagram
  user_accounts
  account_sessions
  account_login_verifications
  members
  teams
  team_members
  team_invitations
  projects
  project_members
  boards
  board_modules
  workflows
  board_yjs_snapshots
  board_yjs_updates
  anonymous_sessions
  board_guest_invites
  board_guest_grants
  board_access_settings
  board_allowed_members
  board_member_permissions
  board_team_guest_invitations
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
  user_accounts ||--o{ account_sessions : fk_account_sessions_user
  user_accounts ||--o{ account_login_verifications : fk_login_verifications_user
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
  boards ||--o{ board_guest_invites : fk_guest_invite_board
  board_guest_invites ||--o{ board_guest_grants : fk_guest_grant_invite
  anonymous_sessions ||--o{ board_guest_grants : fk_guest_grant_session
  boards ||--o| board_access_settings : fk_board_access_settings_board
  boards ||--o{ board_allowed_members : fk_board_allowed_members_board
  boards ||--o{ board_member_permissions : fk_board_member_permissions_board
  boards ||--o{ board_team_guest_invitations : fk_board_team_guest_board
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
```

| 資料表 | 主鍵 | 外鍵數 |
| --- | --- | ---: |
| user_accounts | id | 0 |
| account_sessions | token_hash | 1 |
| account_login_verifications | id | 1 |
| members | id | 0 |
| teams | id | 1 |
| team_members | team_id, email | 2 |
| team_invitations | id | 3 |
| projects | id | 2 |
| project_members | project_id, user_id | 2 |
| boards | id | 4 |
| board_modules | board_id, module_type | 2 |
| workflows | id | 3 |
| board_yjs_snapshots | board_id | 1 |
| board_yjs_updates | update_seq | 1 |
| anonymous_sessions | id | 0 |
| board_guest_invites | id | 1 |
| board_guest_grants | board_id, invite_id, anonymous_session_id | 2 |
| board_access_settings | board_id | 1 |
| board_allowed_members | board_id, email | 1 |
| board_member_permissions | board_id, email | 1 |
| board_team_guest_invitations | id | 1 |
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
