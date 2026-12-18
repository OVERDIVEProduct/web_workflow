# MySQL 內部維護區

現行結構只有 [`schema/s14-contract.json`](schema/s14-contract.json)。全新安裝入口為 [`../S14_全新資料庫初始化.sql`](../S14_全新資料庫初始化.sql)；舊版資料庫不提供自動升級。操作、安全限制、備份與還原統一參閱 [資料庫架構與操作](../../docs/DATABASE_ARCHITECTURE.md)。

## Migration 版本管理

migrations.json 是固定的稽核清單。每筆有完整相對路徑、全域唯一 ID、相依 ID 及 SHA-256（僅正規化 CRLF 為 LF）。清單按相依順序排列，同號的 007／008 不衝突；例如 main.board.comments 和 v42.s05.team-member-identity 是不同分支軌跡，並非前後相替。舊 Migration 仍由對應版本的 runner 以完整檔名執行；不要把本清單全數當成新庫安裝命令。

`schema_migrations` 存版本、契約校驗碼與時間。清單的資料檔校驗碼不寫入 Ledger。S14 不改寫已發布 Migration；新增相依結構時，新增獨立 Migration 與契約版本，更新清單、產生器、ERD 和納管測試。

`mysql/migrations/` 的 SQL 原文與清單校驗碼維持不變，供版本追溯；它們不是 S14 新庫的初始化步驟，也不應直接套用到 S14 庫。S04～S13 Contract、產生的 S13 SQL、舊版安裝器與匯入工具已退出現行專案，需要查閱時使用 Git 原分支及提交紀錄。根目錄其他原作者的手寫 SQL 保留原路徑；執行前須確認用途，不能把它們當成 S14 正式入口。
