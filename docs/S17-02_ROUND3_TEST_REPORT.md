# S17-02 第三輪實作與驗收報告（2026-12-20）

基準：5d29f06，feature/workflow-realtime-collaboration。僅診斷，無 DB schema／Migration、workflow polling、Yjs 同步協定改動。

## 異動
- 新增 apps/api/src/diagnostics/queue.js、writer.js：背景寫入、佇列上限、重試、逾時重建。
- 更新 storage.js：同 host 的 OS lock、分片、24h、全額容量、舊 PID 遷移、匯出。
- 更新 log.js：Pino、警告彙總、HTTP context、CPU/Memory/Event Loop、WS ping/pong、frame counters。
- 更新 API 啟停、RunStore、ACL、MysqlBoardRepository、Yjs gateway、React Provider；新增診斷狀態，保留既有功能。
- 更新 npm manifests/lockfile、CLI 命令、.env.example、操作手冊及交接文件；測試新增並替換舊同步輪替測試。

## 已執行
Linux Node v24.24.0 / npm 11.21.3。npm ci 正常完成（246 packages）。npm 警告 leveldown install script 尚未允許、既有 deprecated 套件；未修改 legacy leveldown。
| 指令/測試 | 結果 |
| --- | --- |
| npm run check (含 db:check) | 通過 |
| npm run build | 通過，既有 bundler directive 警告 |
| node --experimental-strip-types --test apps/api/test/*.test.js apps/worker/test/*.test.js | 364 項：361 通過、0 失敗、3 跳過 |
| node --experimental-strip-types --test apps/web/test/*.test.mjs packages/shared/test/*.test.js | 179 項：179 通過、0 失敗 |
| 合計 | 543 項：540 通過、0 失敗、3 跳過 |
| 檔案診斷專測 | 上述 API 中含 10 項診斷，全部通過 |
| 5 個 logs:* CLI | 隔離暫存目錄，全部 exit 0 |
| Playwright shared-execution.browser.mjs | 嘗試失敗：/usr/bin/chromium wrapper 存在但 /usr/lib/chromium/chromium 執行檔不存在；尚未進入 fixture |
| git diff --check | 通過 |

專測涵蓋三程序各 100 筆，300 筆唯一 eventId 完整；殺死 lock owner 後重新取得；暫時寫入錯誤後 200 筆恢復；真實 10 MB/2 MB/24h；舊分片、ID 雜湊、前端白名單；正式啟用 Pino Terminal、重複警告彙總及 HTTP requestId 同一請求關聯；實際 ws loopback ping/pong RTT、update frame 統計及 close event。最後一輪佇列 200 筆 metadata 放入耗時約 0.148ms （單次本機微型測試，不含磁碟與全系統，不代表協作執行改善前後數據）。3 跳過為真實 MySQL 相關測試，無隔離 MySQL，未操作任何 DB。

## 未驗收與風險
- Windows 跨程序 OS socket lock、Docker 不同 network namespace、Cloudflare/Nginx 代理日誌及正式三帳號 E2E、長時間/大負載均待測。
- journal 穩定後容量上限；原子置換暫存與匯出額外占用、強制中止待寫記錄、鎖 port 碰撞、每小時清理精度、非法或偽造用戶端報告限制見操作手冊。
- 尚未建立完整跨容器/跨 WebSocket trace、SQL profiler 或收集代理原始事件。沒有斷線原因結論。不得把 S17-02 標記完整驗收完成。
