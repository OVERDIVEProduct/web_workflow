# 007 留言資料表操作說明

全新容器由 MySQL entrypoint 依完整檔名排序：`10-workflows-and-members.sql`、`20-accounts.sql`、`30-payments.sql`、`35-v41-board-persistence.sql`、`40-v411-anonymous-sessions.sql`、`50-v411-guest-access.sql`、`55-team-project-access.sql`、`56-board-team-permissions.sql`、`57-board-team-guest-invitations.sql`、`60-comments.sql`、`70-board-comment-projection-state.sql`。金流在帳號表後建立；留言同時依賴帳號與白板表，因此排在白板 migrations 後。既有 Volume 不會因 Compose 更新而重跑初始化。已完成 001–006 的環境使用支援 `DELIMITER` 的 MySQL 8.4 CLI 批次依序執行尚未安裝的 `007_comments.sql`、`008_board_comment_projection_state.sql`，每步驗證後才繼續。需要從 001 開始的環境使用 `mysql/internal/legacy/board_schema_install.sql`。使用新連線，停在第一個錯誤，請勿使用 `--force`。

## 升級前與驗收

1. 確認目標是預期的 `overdrive`。備份 schema、資料及相依物件，並在隔離環境驗證備份可還原。維護帳號須有相關 DDL、例程及表存取權限，並開啟嚴格 SQL 模式、外鍵及唯一性檢查。
2. 停止所有會寫入 comments、workflows、boards、user_accounts 的服務及維護作業。全程只使用一個遷移工作階段。先檢查舊表定義、筆數、白板映射，以及同名例程、暫存表和備份表是否存在。
3. 007 透過 `workflows.id → workflows.board_id → boards.id` 取得新版白板。新白板、留言及討論串 ID 只允許 1～128 個英文字母、數字及連字號，區分大小寫。舊 CHAR 欄位在 MySQL 讀取時會去除尾端填充，007 無法回溯舊寫入時已被捨棄的尾端空格。會員外鍵保留舊值和 NULL，應另行確認非空值的來源可信度，程式不從 author_id 推算。
4. 先複製首則留言，再複製回覆。比對筆數及每筆映射後的鍵、正文、作者、時間、座標、狀態與兩個生成 ID。文字逐位元組比對，NULL 與空字串分開處理。通過後才原子切換。新版重跑會以同一份 DDL 建立空的比對表，核對欄位、索引、約束與表設定後清理。
5. 在恢復服務前確認留言筆數、白板對應、留言和回覆、三組外鍵、CHECK 及無殘留例程或暫存表。保留 CLI 輸出與驗收紀錄。

## 失敗與物件殘留

- SQL 驗證或複製失敗時，例程會保留原始診斷、回滾複製並清理本次建立的暫存表。外層先移除本次例程，再輸出 `comments_v004_error` 並透過 SQL 錯誤讓 CLI 回傳非零。CLI 最終的 `ERROR 1242` 是明確的失敗狀態，原因請看前面的原始診斷。逐筆核對失敗會同時輸出差異筆數，保持停寫，保存輸出，核對白板映射與原表欄位後才重跑。
- DDL 會隱含提交。斷線、中止或清理本身失敗時，可能仍有例程、暫存表，或已完成切換。先保持停寫，確認遷移連線已停止。用 `information_schema.ROUTINES`、`information_schema.TABLES`、`SHOW CREATE PROCEDURE`、`SHOW CREATE TABLE` 與唯讀筆數查詢查清各物件來源和狀態。以 comments 的白板外鍵及備份是否存在判斷切換是否完成。只有維護人員確認物件屬於失敗的 007、資料已備份且暫存內容可重建後，才人工移除殘留。來源不明或有新寫入時先保全現況並交由團隊判定。重跑不會接管同名例程或暫存表。

## 備份保留與回切

- `comments_v003_backup` 保有舊外鍵。它可能限制舊 workflows 的刪除，會員刪除也會把其會員關聯設為 NULL。因此仍需保留外部備份。清理前須確認外部備份可還原、筆數和逐筆內容與關聯驗收完成、復原窗口已關閉，且無依賴或待保全增量。由團隊核准後才可人工封存或清理；未核准前保留備份表。
- 需要回切時先停寫。若新版已恢復寫入，先匯出及逐筆核對切換後新增、編輯和邏輯刪除的資料，確認新版白板可反向映射，且舊欄位可容納相關 ID。訂妥重播或合併方式後才復原。舊版環境可在確認目標名未使用後，以 `RENAME TABLE comments TO comments_v004_failed, comments_v003_backup TO comments;` 原子回切並保留新版表供核對。再次升級前，須由維護人員處理保留表的外鍵及 CHECK 名稱衝突。沒有舊表的環境依升級前備份復原。

## 隔離測試

從專案根目錄執行 `python3 mysql/tests/test_comments_migration.py`。測試需要本機 Docker 已有 `mysql:8.4` 映像，會建立無網路、暫存資料目錄及隨機名稱的容器。異常複製測試只在記憶體改寫要餵給測試容器的 SQL，工作區的 Migration 保持原樣。
