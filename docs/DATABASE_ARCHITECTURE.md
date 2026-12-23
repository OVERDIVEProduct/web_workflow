# OVERDRIVE S14 資料庫架構與操作

目前分支以 S14 作為全新安裝架構。全站、多人範例白板及隔離資料庫驗收以實際測試結果為準；未完成前不可作為正式部署版本。

## 架構

S14 全新資料庫包含 30 張表、221 欄、48 個外鍵。移除 anonymous_sessions、board_guest_invites、board_guest_grants、board_access_settings、board_allowed_members、board_member_permissions、board_team_guest_invitations。保留其他正式資料表，並以 boards.access_mode 儲存團隊白板存取模式。MySQL 8.4 的隔離測試庫已通過結構檢查；既有使用者資料庫未執行 SQL。

## S14 新手導覽修訂版 014

ERD 的 `user_accounts` 新增可空欄位 `onboarding_stage VARCHAR(16)`，表與外鍵關係不變。已完成 013 的本機庫請先備份，再依 [導覽升級與驗收](onboarding.md) 執行 014。不可直接執行 014 的 ALTER 檔，須由包裝程式核對契約及更新 Ledger。

## S14 留言通知修訂版 013

29 表版 S14 可依 [留言通知更新說明](comment-notifications.md) 單獨執行 013。28 表版或未知校驗碼請停下檢查。013 只新增通知表及更新契約校驗碼，不回填歷史通知。

## 初始化與限制

- 產生 SQL：`npm run db:generate`；檢查契約、Migration 校驗碼及 ERD：`npm run db:check`。
- 僅對全新空資料庫執行 `mysql/S14_全新資料庫初始化.sql`，或依 `npm run db:setup` 的計畫執行 `npm run db:init`。
- 初始化 SQL 僅接受空庫或結構與 Ledger 完全相符的 S14 庫；重跑只驗證。
- `mysql/S14_舊庫升級不支援.sql` 只回報錯誤，不修改既有資料；`db:update` 對 S14 既有舊版資料庫回報 blocked。
- 不得將 S13 舊庫套用 S14 初始化檔。若需保留歷史資料，須另行設計、審核及驗證遷移流程。
- 主線新增密碼重設資料表後，新建 S14 契約為 29 表；原先已初始化的 28 表 S14 實例也不符合新版契約。請先備份及獨立評估資料處理，不能把全新初始化 SQL 當成現有資料庫升級腳本。
- `npm run db:verify -- --target=資料庫名稱` 檢查 S14 契約與單筆 Ledger。資料庫指令限定 MySQL 8.4、127.0.0.1、非 3306 隔離埠，目標名稱需與 MYSQL_DATABASE 相同。

## 歷史檔案與版本管理

現行專案只載入 `mysql/internal/schema/s14-contract.json`，並只產生 S14 初始化與舊庫拒絕 SQL。S04～S13 的契約、產生 SQL、舊版安裝器、匿名開發 SQL、匯入候選、診斷腳本及純歷史相容性測試已從現行專案移除；原內容仍可由 Git 原分支與提交紀錄追溯。已發布 Migration **原文未改**，`mysql/migrations/` 和 `mysql/internal/migrations.json` 留在原路徑，由 `npm run db:check` 核對 ID、相依與 SHA-256。Migration 原始 SQL 中指向舊 runner 的註解也是發布原文的一部分，僅供歷史閱讀，不代表現行專案仍提供舊庫升級命令。

根目錄其他原作者的手寫 SQL 保留原路徑；它們不是 S14 正式入口，執行前須個別確認用途與目標。資料庫常用命令與操作流程以本頁為準，歷史 Migration 的說明文件只作版本追溯。

Schema Contract、正式 SQL 與本頁 ERD 應同步產生並執行 `npm run db:check`；已發布 Migration 不重用 ID、不改寫內容或校驗碼。歷史庫升級目前會被拒絕，應先保留可還原備份並審查獨立遷移方案。

## S14 實體關聯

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
  comment_notifications
  comments ||--o{ comment_notifications : fk_notice_message
  user_accounts ||--o{ comment_notifications : fk_notice_actor
  user_accounts ||--o{ comment_notifications : fk_notice_recipient
  board_comment_projection_state
  account_password_resets
  user_accounts ||--o{ account_sessions : fk_account_sessions_user
  user_accounts ||--o{ account_login_verifications : fk_login_verifications_user
  user_accounts ||--o{ teams : fk_teams_owner_user
  teams ||--o{ team_members : fk_team_members_team
  user_accounts ||--o{ team_members : fk_team_members_user
  teams ||--o{ team_invitations : fk_team_invite_team
  user_accounts ||--o{ team_invitations : fk_team_invite_sender
  user_accounts ||--o{ team_invitations : fk_team_invite_recipient
  teams ||--o{ projects : fk_projects_team
  user_accounts ||--o{ projects : fk_projects_owner
  projects ||--o{ project_members : fk_project_members_project
  user_accounts ||--o{ project_members : fk_project_members_user
  user_accounts ||--o{ boards : fk_boards_creator
  user_accounts ||--o{ boards : fk_boards_owner
  teams ||--o{ boards : fk_boards_direct_team
  projects ||--o{ boards : fk_boards_project
  boards ||--o{ board_modules : fk_board_modules_board
  user_accounts ||--o{ board_modules : fk_board_modules_updated_by
  boards ||--o{ workflows : fk_workflows_board
  user_accounts ||--o{ workflows : fk_workflows_updated_by
  user_accounts ||--o{ workflows : fk_workflows_owner
  boards ||--o{ board_yjs_snapshots : fk_board_yjs_snapshots_board
  boards ||--o{ board_yjs_updates : fk_board_yjs_updates_board
  user_accounts ||--o{ orders : fk_orders_account
  orders ||--o{ order_items : fk_items_order
  orders ||--o{ payment_attempts : fk_attempt_order
  payment_attempts ||--o{ payment_notifications : fk_notification_attempt
  payment_attempts ||--o{ payment_jobs : fk_job_attempt
  boards ||--o{ board_invitations : fk_board_invitation_board
  user_accounts ||--o{ board_invitations : fk_board_invitation_recipient
  user_accounts ||--o{ board_invitations : fk_board_invitation_sender
  boards ||--o{ board_members : fk_board_member_board
  user_accounts ||--o{ board_members : fk_board_member_user
  board_invitations ||--o{ board_members : fk_board_member_invite
  boards ||--o{ board_member_rules : fk_board_rule_board
  user_accounts ||--o{ board_member_rules : fk_board_rule_user
  user_accounts ||--o{ audit_logs : fk_audit_actor
  audit_logs ||--o{ event_outbox : fk_outbox_audit
  boards ||--o{ board_favorites : fk_board_favorites_board
  user_accounts ||--o{ board_favorites : fk_board_favorites_user
  boards ||--o{ comments : fk_comments_board
  comments |o--o{ comments : fk_comments_v004_thread_root
  user_accounts |o--o{ comments : fk_comments_v004_user_account
  boards ||--o| board_comment_projection_state : fk_comment_projection_state_board
  user_accounts ||--o{ account_password_resets : fk_password_resets_user
```

| 資料表 | 主鍵 | 外鍵數 |
| --- | --- | ---: |
| user_accounts | id | 0 |
| account_sessions | token_hash | 1 |
| account_login_verifications | id | 1 |
| account_password_resets | id | 1 |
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

## 資料表用途與欄位字典

| 類別 | 資料表 | 用途 |
| --- | --- | --- |
| 帳號與工作階段 | `user_accounts`、`account_sessions`、`account_login_verifications`、`account_password_resets`、`members` | 註冊資料、登入憑證雜湊、驗證、密碼重設權杖與既有會員相容欄位 |
| 團隊與專案 | `teams`、`team_members`、`team_invitations`、`projects`、`project_members` | 成員角色、邀請與專案歸屬 |
| 白板與協作 | `boards`、`board_modules`、`workflows`、`board_yjs_snapshots`、`board_yjs_updates` | 白板歸屬、畫布內容、工作流程及正式 Yjs 保存 |
| 分享與權限 | `board_invitations`、`board_members`、`board_member_rules` | 正式會員邀請、白板授權與指定成員規則；團隊模式在 `boards.access_mode` |
| 交易 | `orders`、`order_items`、`payment_attempts`、`payment_notifications`、`payment_jobs` | 訂單、付款嘗試、通知及處理工作 |
| 稽核與事件 | `audit_logs`、`event_outbox`、`schema_migrations` | 操作紀錄、事件傳遞與資料庫版本 Ledger |
| 互動 | `board_favorites`、`comments`、`board_comment_projection_state` | 收藏、留言及留言投影狀態 |

完整 **221 欄**的名稱、資料型別、可空值、預設值、字元排序規則與來源 DDL，以 [`mysql/internal/schema/s14-contract.json`](../mysql/internal/schema/s14-contract.json) 的每張表 `columns` 欄位為準；同一檔案也列出主鍵、索引與 **48 個外鍵約束**。本頁 ERD 應與該契約一起閱讀，執行 `npm run db:check` 可檢查一致性。七張舊匿名／訪客表只可出現在歷史 Migration 或退場說明中，S14 全新 SQL 不會建立。

## 帳號、備份與還原

Docker Compose 使用 `overdrive_app` 存取 `overdrive`，其密碼來自不進 Git 的 `infra/secrets/mysql-app.txt`；root 密碼由 `infra/secrets/mysql-root.txt` 提供，僅用於初始化與維護。應用程式、Execution API 不使用 root 帳號。只為指定的 `overdrive` schema 授權，不把密碼寫入 `VITE_` 前綴的前端環境變數。

備份以 `powershell -ExecutionPolicy Bypass -File infra/backup.ps1` 執行，產物位於 `infra/backups/<UTC 時間>/`，含 MySQL SQL 與獨立 Collaboration 資料卷封存。還原應先使用新的 Compose 專案名稱與獨立連接埠演練，核對同版 S14 結構與資料後才考慮正式還原；詳見 [`infra/README.md`](../infra/README.md#備份和還原)。不得將舊版備份直接覆寫 S14 庫，也不得用刪除資料卷處理版本不符。
