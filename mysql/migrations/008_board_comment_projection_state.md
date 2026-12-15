# 008 留言投影狀態部署

008 僅建立伺服器專用狀態表，既有白板維持原 Yjs 持久化。007 及金流 SQL 不需改寫。

## 升級及驗證

1. 暫停 API、協作及其他白板寫入程序。備份資料庫與 Yjs Snapshot／Journal，並驗證備份可還原。若 007 未安裝，先依 007 文件處理。既有 MySQL Volume 不會重跑 Compose 初始化。
2. 用 MySQL 8.4 CLI 在正確的 `overdrive` schema 執行 `008_board_comment_projection_state.sql`。檢查退出碼及 `005 projection state verified`。定義不符時保留原表並中止，先核對 `SHOW CREATE TABLE` 與備份。新 Volume 會在 `60-comments.sql` 後執行 `70-board-comment-projection-state.sql`。
3. 首次建立狀態表應為空。重跑 008 必須原樣保留啟用紀錄。核對主鍵、白板外鍵、CHECK 與 `TIMESTAMP(6)`。待所有白板寫入程序完成升級才恢復寫入。單獨升級 API 或協作程序、讓舊程序繼續寫入已啟用白板，可能造成留言投影落後。
4. 透過正式新建、非空範本及 JSON 匯入（含正式副本）建立的新板，驗證初始快照、模組與空留言後同交易啟用。既有板仍需[獨立證據與歷史對帳](comments-backfill.md)。軟刪除保留啟用紀錄。白板永久刪除仍依 #79 先處理留言及其他相依資料。

## 回復

已啟用後若需退回舊寫入程序，先停寫，保全狀態表、comments、白板模組及 Yjs Snapshot／Journal，再依同一一致性備份演練回復。以舊版本繼續寫入，或只移除啟用紀錄，都會破壞投影完整性。未啟用而需停止本次部署時可保持空表，避免在排錯時新增破壞性 DDL。
