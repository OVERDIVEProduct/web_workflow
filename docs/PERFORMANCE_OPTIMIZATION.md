# 工作流程與白板效能改善

| 使用情境 | 改動與保留的行為 | 原始碼 |
|---|---|---|
| 大量節點輸出 | 減少重複複製及序列化，保留完整執行結果和容量檢查。 | [Worker](../apps/worker/src/workflowExecution.js)、[RunStore](../apps/api/src/runStore.js) |
| 多人查看執行進度 | 重用未變更的摘要，按需補查結果。通知通道失效時保留 HTTP 備援，讀寫權限仍由服務端檢查。 | [通知監聽](../apps/web/src/features/workflow/api/runEventWatch.ts)、[摘要](../apps/web/src/features/workflow/api/useBoardRunSummaries.ts) |
| 瀏覽大量資料 | 在目前頁碼輸入有效數字後按 Enter 跳頁，沿用原有搜尋與分頁。 | [Data Viewer](../apps/web/src/features/workflow/components/NodeDataViewer.tsx) |
| 移動大型白板 | 沒有本機或共享執行結果時，略過連接線標籤計算。仍過濾舊版連線，執行時保留結果標籤。 | [編輯器](../apps/web/src/features/workflow/components/WorkflowEditor.tsx) |
| 資料庫忙碌 | 限制排隊長度並監測等待時間。預設連線數 5、排隊上限 25，分別由 MYSQL_POOL_LIMIT、MYSQL_POOL_QUEUE_LIMIT 設定。 | [連線池](../apps/api/src/mysqlConfig.js) |

## 白板保存與恢復

[Yjs 儲存層](../apps/api/src/boardModules/mysqlYjsRepository.js) 使用新增成功時 MySQL 回傳的序號，重送時仍查原序號。檢查快照版本和水位時省去讀取舊快照內容。

[協作服務](../apps/api/src/boardModules/boardCollaboration.js) 等交易成功後才套用並廣播更新。沿用每 100 筆成功更新建立快照的策略，沒有導入定時批次寫入或自動清除歷史更新。重啟時載入快照，再重播水位之後的更新。歷史容量仍需監測。

## 驗證與排查

大型白板曾試用 React Flow 可視範圍裁切，測量結果未呈現穩定改善，因此未啟用。千物件白板仍可能卡頓。詳見[測試報告](PERFORMANCE_TEST_REPORT.md)、[日誌手冊](LOG_GUIDE.md)及 [Cloudflare 操作手冊](QUICK_TUNNEL_WINDOWS.md)。
