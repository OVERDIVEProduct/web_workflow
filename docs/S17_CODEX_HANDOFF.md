# S17 Codex 接續說明
基準 `ed45f99`（第三輪）；本交付保留 `feature/workflow-realtime-collaboration`、原所有 Git refs/Remote/歷史。本輪未 push、未建立 PR、未合併 main；不得在接續驗收自動上傳或清庫。

## 本機接續
解壓完整 ZIP（不要覆蓋既有工作區）到新目錄，以 VS Code 開啟 web_workflow：
```powershell
git status
git branch --show-current
git log -5 --oneline
git remote -v
npm ci
npm run check
npm run build
node --experimental-strip-types --test apps/api/test/*.test.js apps/worker/test/*.test.js
node --experimental-strip-types --test apps/web/test/*.test.mjs packages/shared/test/*.test.js
```
使用原啟動腳本；若使用 Cloudflare/代理，依舊設定 Origin 白名單。不得把 local execution 暴露到外網。Log 使用 S17_LOG_GUIDE.md；詳細測試限制為 S17_IMPLEMENTATION_AND_TEST_REPORT.md。

## 給 Codex 的下一條指令
先讀 AGENTS.md、docs/S17_IMPLEMENTATION_AND_TEST_REPORT.md、S17_PERFORMANCE_REPORT.md、S17_LOG_GUIDE.md。沿用當前分支，不建立新專案、不重寫歷史、不變動資料表或操作正式／共用 DB。先準備隔離 MySQL 8.4、Windows Chromium、三個測試會員；執行既有 DB/browser 測試與新增端點驗收。確認 A/B editor、C viewer 的執行結果、取消權限、跨白板隔離、撤權、閒置、網路失聯與恢復、執行及 Yjs 分別斷線。驗證 Vite/Nginx/Cloudflare 實際邊界。用 Logs 重現原問題，記錄前後 CPU、Memory、Event Loop、API/DB、Close Code、ACK、重連時間及斷線率；只有證據支持才修正。測試 Log Windows/跨容器/代理收集及容量；尚未驗證者明確記錄。不得 Push、PR、合併 main。完成本機 commit 與更新驗收報告。

## 注意
原 Git 中可能包含既有 worktree 管理資訊與本機路徑，為保留完整歷史未移除；不要直接 prune/reset。ZIP 不含 node_modules、.env、日誌、DB 備份，使用 npm ci。只有在測完且你明確決定上傳時，才自行執行 `git push -u origin feature/workflow-realtime-collaboration`；此非本次操作。
