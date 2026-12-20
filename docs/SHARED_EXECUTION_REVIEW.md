# 多人工作流程執行協作｜實作與 Codex 交接

## 功能

- 正式白板：`board:read` 允許讀取同一白板指定 Run ID 的節點輸入、輸出、錯誤、HTTP 回應摘要；`workflow:execute` 允許取消同白板執行。檢視者不可取消或發起執行。
- 頂部「協作執行」選擇紀錄，開啟獨立 ExecutionPanel / Data Viewer。與自己的執行歷史、Pin Data、Mapping、Yjs 分離。可在執行中切換紀錄。
- RunStore 保存取消者名稱，第一個有效取消者不會被後續取消覆蓋；終止後不再取消。取消不回滾已完成的外部操作。
- 每次讀取重新檢查 ACL，跨白板 Run ID 拒絕。其他成員不取得原始 workflow snapshot（可能含請求設定及憑證）；完整節點資料仍會共享，業務資料本身可能含敏感資訊，分享白板前應確認。
- 共享面板以 revision 查詢未變更的結果，減少重複傳輸；前景 1.2 秒、背景／終止後約 5 秒輪詢，403/404/401 清除資料並停止。現有摘要最多 8 筆；執行結果仍為短期記憶體資料（TTL、容量及重啟限制沿用）。自己的歷史與部分執行快取仍保持原有 owner scope。
- 無新增套件、資料表、Yjs 協定或資料庫 Migration。範例／本機白板不變。

## 驗收結果（2026-12-20）

Linux / Node 22.16.0，使用原始 ZIP 內可用的依賴套件。

| 驗收 | 結果 |
| --- | --- |
| API + Worker | 354 項：351 通過、0 失敗、3 跳過 |
| Web + Shared | 179 項：179 通過、0 失敗 |
| 合計 | 533 項：530 通過、0 失敗、3 跳過 |
| npm run check（含 db:check） | 通過 |
| Production Build | 未通過環境啟動：Windows Rolldown native binding 不適用 Linux |
| 三個瀏覽器 fixture | 已新增，未能執行：同一 Vite native binding 問題 |
| 正式 MySQL / 三帳號端到端 | 未執行；三項 MySQL 測試跳過 |

npm registry DNS EAI_AGAIN，無法安裝 Linux native binding。沒有宣稱正式部署或完整瀏覽器驗收成功。

## Git 交接

原始 HEAD：`c045dafa0d55e08809ef25f125f1b8069efc406b`，分支 `feature/workflow-run-live-status`。
原始 ZIP 有 26 個已追蹤修改檔及 11 個未追蹤檔；為了 Push 就緒，將原始非忽略異動獨立建立 baseline commit，再建立本次功能 commit。原始 Git 歷史及分支保留；未 Pull、Merge、Rebase、Push 或建立 PR。未查詢遠端最新狀態。Commit 使用中性本機交付身分，非冒用使用者身分。原始已追蹤的備份檔未變更；未進行完整 Git 歷史秘密掃描。ZIP 保留原始私有設定，不應公開分享 ZIP。

## Windows / Codex 接續驗收

解壓縮至新的資料夾，不覆蓋其他工作區。在該資料夾用 VS Code 開啟，交給 Codex：

> 請閱讀 docs/SHARED_EXECUTION_REVIEW.md，確認 Git 狀態、兩個本機 commit 及遠端分支。先 npm ci、npm run check、npm run build，執行下列測試及三個正式帳號驗收。只修正已證實的本次問題，保留原本分支與 Git 歷史。不得清空資料庫、匯入初始化 SQL、操作正式庫、擅自 Push 或建立 PR。回報結果與剩餘限制，若需修正則建立獨立 commit，最後提供安全 Push 指令。

```powershell
git status
git log -3 --oneline
npm ci
npm run check
npm run build
node --experimental-strip-types --test apps/api/test/*.test.js apps/worker/test/*.test.js
node --experimental-strip-types --test apps/web/test/*.test.mjs packages/shared/test/*.test.js
node apps/web/test/browser/shared-execution.browser.mjs
```

正式白板驗收：A/B 為編輯者、C 為檢視者。A 執行含可控延遲的工作流程；B/C 透過協作執行查看資料；C 無法取消；B 取消 A，三方看到取消者及狀態；B 同時執行的另一筆不受影響；撤銷 C 存取權限後資料清除。使用隔離開發庫，不驗收真實 Email／金流。

確認遠端狀態及測試後，首次 Push 可執行 `git push -u origin feature/workflow-run-live-status`；後續 `git push`。若遠端已有不同提交，不得 force push，先由 Codex 盤點差異。
