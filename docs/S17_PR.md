## 功能新增
- 新增獨立工作流程執行 WebSocket 事件通道，支援執行狀態、共享執行摘要與完整結果更新通知。
- REST API 保留原本啟動、取消、完整結果與權限功能；WebSocket 斷線或不可用時以原 HTTP Polling 備援。
- 透過心跳、指數退避重連、補查最新狀態及事件合併改善即時更新。
- 新增 Log 查詢及執行通道、心跳、慢連線診斷。

## 功能修改與修正
- 將 WorkflowEditor、SharedExecutionPanel、useBoardRunSummaries 的固定狀態輪詢改為事件驅動。
- 分離工作流程執行傳輸及 Yjs 協作通道，避免完整執行結果進入協作協定。
- 正式及範例白板新增獨立心跳、慢速連線保護；保留 Yjs 原有同步與 durability。
- 保留 session、Origin、ACL、編輯者取消、檢視者唯讀完整結果、跨白板隔離。
- 新增 Vite、Nginx 執行事件路由，不新增 DB 表或 Migration。


## 測試與驗收

- 以最新 origin/main c045daf 重建。Node 回歸 549 通過、3 項實庫跳過，兩項 Chrome fixture 通過。
- 24 連線案例另連跑三輪通過。四客戶端 fixture 的 REST 請求從 37 降至 16，回應 38.81 降至 16.78 MB。
- 實庫、長時間三帳號、實際 Nginx / Cloudflare 與現場斷線根因尚未驗證。詳見 [主線整合與驗收](S17_MAIN_INTEGRATION.md)。
