# S17 主線重建與驗收

重新 fetch 後 origin/main 為 c045dafa0d55e08809ef25f125f1b8069efc406b。原功能分支 e883048 直接承接此主線。這個工作區沒有先前的 26c770a、8529c5c 或開發分支，因此從最新主線重建 feature/workflow-collaboration，以 squash 整合原分支並重做 Worker 負載修正。沒有合併衝突。舊工作區的 YouBike 匯入檔和矩陣產物未收錄於此重建。

## 變更與影響

- 保留主線 S14 白板資料、ACL、登入與種子設定。排除首頁重試、額外種子工具及與其相依的回歸設定。資料庫結構無異動。
- 正常的執行 WebSocket 停止定時 HTTP 輪詢；REST 負責執行、取消、完整結果及復原補查。WebSocket 與 Yjs 各走自己的路由。開發及部署代理規則加入兩條執行 WebSocket 路徑。
- Worker 在節點之間讓出 I/O，未訂閱事件時略過快照複製。RunStore 接收 Worker 已複製的自有快照時避免第二次複製。其他呼叫與讀取仍有複製隔離。
- Pino / pino-pretty 診斷啟用方式、10 MB 總容量、2 MB 分片、24 小時保存及查詢命令見 S17_LOG_GUIDE.md。診斷測試涵蓋遮蔽、輪替、競爭、鎖復原與查詢，跨容器共享配額及所有實際故障來源尚未驗證。

## 當前工作區的驗收

- Node 回歸 552 項，549 通過、0 失敗、3 跳過（真實 MySQL）。含離線 Execution HTTP/WS、Vite 代理、權限、取消、重連、心跳及 Yjs 同步。
- Chrome Playwright shared-execution 和 run-summary fixture 通過。模擬三身分的共享結果、編輯者取消、檢視者唯讀、撤權、重新載入與 HTTP 備援。
- 24 WebSocket、100 次更新及心跳的案例獨立重跑三輪，耗時約 263–467 ms，均通過。未更改驗收等待上限。先前測試逾時與現場斷線均未重現。
- 四客戶端、約 1 MiB 結果的 loopback fixture，以 450 ms 輪詢與 WS 通知後 REST 補查比較。REST 37 → 16 次，回應 38.81 → 16.78 MB，CPU 1797 → 984 ms，最高事件迴圈延遲 158.73 → 106.23 ms。兩次更新的觀察延遲 57 / 39 → 180 / 161 ms。WS 通知共 12 則、280 bytes。以上為同機單次樣本。
- Yjs 心跳、慢連線隔離與獨立執行串流均有針對性測試。現場 close code、代理及服務時間序列仍缺，根因未定。

## 未驗證

MySQL 8.4 實庫、實庫三帳號長時間協作、真實 Nginx / Cloudflare、實際 CPU / DB / 網路故障注入與完整全產品瀏覽器回歸未驗證。本次未連線正式或共用資料庫，也未新增資料表。原分支的歷史報告保留原測試環境與結果。
`npm run check`（含靜態 DB 契約及 TypeScript）、`npm run build` 和 Git diff --check 通過。Build 提示 chunk 大小與 React module directive。
