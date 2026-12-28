# WebSocket 資源配額

正式白板、Metadata 及執行事件通道使用 `apps/api/src/webSocketQuotas.js`。
不修改 MySQL Schema，不執行資料庫升級，不把配額計數寫入 MySQL。

## 計數範圍與預設值

配額在單一 Node 程序內共用。主 API 的白板及 Metadata 共用同一管理器；
Execution API 位於另一程序，使用自己的管理器。512 是每程序上限，**不是整個部署的總上限**。
多實例／多程序目前沒有跨實例的帳號或白板計數；如需部署總配額，須在部署層分配容量，
並另行導入有租約及故障回收能力的共用協調機制，不能把程序內 Map 宣稱為部署總額。
本次範圍不新增 Redis 或其他基礎設施。

| 項目 | 預設值 | 環境變數 |
| --- | ---: | --- |
| 每程序總連線（含驗證中、關閉中） | 512 | `WS_CONNECTIONS` |
| 白板通道總連線 | 256 | `WS_BOARD_CONNECTIONS` |
| Metadata 通道總連線 | 128 | `WS_METADATA_CONNECTIONS` |
| 執行事件通道總連線 | 128 | `WS_RUN_CONNECTIONS` |
| 每帳號正式白板連線 | 8 | `WS_BOARD_PER_ACCOUNT` |
| 每帳號 Metadata 連線 | 16 | `WS_METADATA_PER_ACCOUNT` |
| 每帳號執行事件連線 | 8 | `WS_RUN_PER_ACCOUNT` |
| 每白板協作連線 | 32 | `WS_BOARD_PER_BOARD` |
| 每白板執行事件連線 | 32 | `WS_RUN_PER_BOARD` |
| 同時進行的連線驗證／本機訂閱 | 64 | `WS_PENDING` |
| 驗證／本機訂閱期限 | 10,000 ms | `WS_HANDSHAKE_MS` |
| 超額斷線寬限 | 2,000 ms | `WS_CLOSE_MS` |

帳號限制跨同一程序中的分頁、瀏覽器及裝置合計；三通道各自計算帳號連線。
會員採驗證後的帳號 ID，訪客採已驗證的訪客工作階段身分。
本機執行事件須先通過執行紀錄的 owner session 驗證，才以該 owner 計數，不能任意填寫 session key 取得名額。
本機尚未訂閱的連線只占程序、通道及 pending 配額，不先占任何白板或帳號名額。
正式執行事件在 WebSocket 升級前完成授權，避免未授權連線占用白板名額。

握手逾時會關閉 socket；若底層資料庫驗證尚未結束，pending 名額仍保留到驗證實際結束，
避免反覆斷線繞過並行驗證限制。若驗證永久卡住，須修復資料庫連線／查詢逾時並依既有程序操作恢復服務，
不透過清空計數器放行更多查詢。各通道關閉時取消未完成握手，移除升級監聽並中止現有連線。

## 訊息速率

使用可隨時間補充的 token bucket，依實際收到的應用訊息位元組計數，在解析與入列前限制。

| 項目 | 持續速率 | 突發容量 | 環境變數 |
| --- | ---: | ---: | --- |
| 每連線訊息數 | 60／秒 | 120 則 | `WS_MESSAGES_PER_SECOND`、`WS_MESSAGE_BURST` |
| 每連線位元組 | 1 MiB／秒 | 8 MiB | `WS_BYTES_PER_SECOND`、`WS_BYTE_BURST` |
| 每帳號跨連線訊息數 | 240／秒 | 480 則 | `WS_ACCOUNT_MESSAGES_PER_SECOND`、`WS_ACCOUNT_MESSAGE_BURST` |
| 每帳號跨連線位元組 | 4 MiB／秒 | 16 MiB | `WS_ACCOUNT_BYTES_PER_SECOND`、`WS_ACCOUNT_BYTE_BURST` |
| 每連線 ping／pong 控制訊框 | 10／秒 | 20 則 | `WS_CONTROL_PER_SECOND`、`WS_CONTROL_BURST` |

Awareness、同步、更新、儲存確認及未知應用訊息都計數。Metadata 維持唯讀，
執行事件完成一次訂閱後不再接受應用訊息。三通道關閉 WebSocket 壓縮。
既有單則上限維持：白板 8 MiB，Metadata 及執行事件 1 KiB。
MiB = 1,048,576 bytes；所有環境變數中的容量以 bytes 表示。

帳號速率在最後一條連線關閉後保留 60 秒，避免透過重連重設帳號額度；
保留最多 4,096 個帳號，滿額時拒絕新身分，既有身分仍能使用。
可設定 `WS_RATE_IDLE_MS` 及 `WS_RATE_ACCOUNTS`；idle 時間應大於帳號 token bucket 的完整回補時間。

## 更新與工作佇列

以下包含正在處理與等待中的工作，筆數或大小任一達限即拒絕新工作。

| 範圍 | 筆數 | 原始資料大小 | 環境變數 |
| --- | ---: | ---: | --- |
| 每連線 | 32 | 8 MiB | `WS_SOCKET_JOBS`、`WS_SOCKET_BYTES` |
| 每帳號跨連線 | 64 | 16 MiB | `WS_ACCOUNT_JOBS`、`WS_ACCOUNT_BYTES` |
| 每白板 | 256 | 32 MiB | `WS_BOARD_JOBS`、`WS_BOARD_BYTES` |
| 每程序 | 2,048 | 128 MiB | `WS_JOBS`、`WS_BYTES` |

同步要求及儲存確認亦計入工作數與接收訊框大小。拒絕帶尾隨資料的同步、更新、
Awareness 及確認訊框，避免短 payload 的 view 保留整個大訊框卻只按短 payload 計數。
HTTP Graph 儲存依序列化 Graph 大小，在載入房間前預留額度；回應沿用 HTTP 錯誤契約及 `WS_QUOTA_EXCEEDED` code。
直接呼叫持久化管線也須預留額度；房間持有的有效預留可傳給管線，避免重複計數。
成功、失敗或跳過工作均釋放額度，未開始的斷線來源工作不再寫入或取得確認。
這些工作仍占額度直到被排程跳過，不會在斷線時提早釋放實際仍保留的記憶體。

房間在帳號間輪流取一筆工作，同帳號內維持 FIFO，以保留更新與確認的順序。
慢速接收端在發送前以「現有 bufferedAmount + 本次訊息」檢查上限：
白板 16 MiB、Metadata 64 KiB、執行事件 16 KiB；只移除該接收端。

上述大小不包含 Yjs 文件、Graph 投影、快照、解析及資料庫驅動程式配置。
128 MiB 的佇列額度不代表程序只使用 128 MiB 記憶體。

## 拒絕、斷線及恢復契約

- 帳號／白板連線額滿：升級前回 HTTP 429。程序、通道或 pending 容量不足：HTTP 503。
  配額拒絕附 `Retry-After: 5`。瀏覽器原生 WebSocket 不會向 JavaScript 暴露握手 HTTP 狀態或此標頭，
  前端遇到這類失敗採一般連線錯誤及退避重試，不能聲稱能分辨每種握手拒絕。
- 速率或工作配額超額：同步標記來源為停止接收，以 1013 關閉，2 秒內未完成關閉則 terminate。
  後續更新／確認不再解析或入列，不使整個房間失效。
- 被拒絕更新不套用、不寫入、不廣播、不取得成功確認。已開始且成功提交的交易仍有效；
  關閉來源的確認不再送出，重連後由同步及新的持久化確認判定結果。
- 前端斷線時清除舊確認並保留頁面內未確認編輯。正式白板以 1 秒起始、最多 15 秒的
  指數退避加 0～500 ms 隨機延遲重連，成功持久化確認後重設重試次數。
  4400～4499 的終止性錯誤維持既有停止重試規則。
- 重連會重新驗證權限、交換 Yjs 狀態並重送尚未持久化的差異。
  收到本次連線的正確持久化確認後才顯示已儲存。未確認內容只保留在原頁面的記憶體，
  不保證關頁後仍存在；沿用既有匯出與離頁提醒。
- Metadata 採既有指數退避加隨機延遲，恢復後重新查詢資料。
  執行事件沿用退避重連、通知合併及 REST polling 備援，不因訂閱失敗停止工作流程。

## 調整、觀測與驗收

所有 `WS_*` 設定在程序啟動時讀取，必須為正整數；更改後需重新啟動。
先在隔離環境調整，再測試實際大型白板、初始同步、拖曳及貼上資料。
特別注意接近 8 MiB 的同步訊框加上同時發送的其他訊息可能耗盡突發額度；
必要時增加 `WS_BYTE_BURST`，但須維持合理的佇列與程序記憶體預算。
不要只增加服務總額而忽略帳號公平性與資料庫吞吐量。

沿用既有 opt-in diagnostics：`ws.quota_rejected` 記錄類別及 HTTP status；
`ws.quota_disconnected` 記錄 1013；`ws.work_completed` 記錄工作等待加處理耗時；
`ws.quota_usage` 每 15 秒記錄 connections、count（pending）、updateCount（工作數）、updateBytes（佇列 bytes）。
搭配既有 `system.performance` 的 RSS、heap 及事件迴圈延遲評估容量。
拒絕事件沿用重複日誌彙整，不記錄訊息內容、帳號原始 ID、權杖或憑證。

相關測試：

```powershell
node --test apps/api/test/webSocketQuotas.test.js apps/api/test/boardDurability.test.js apps/api/test/boardCollaboration.websocket.test.js apps/api/test/yjsPersistencePipeline.test.js apps/api/test/boardPersistence.test.js apps/api/test/runEventsGateway.test.js apps/api/test/s09Metadata.test.js apps/api/test/socketHealth.test.js apps/api/test/diagnostics.test.js apps/web/test/collaboration-save-status.test.mjs apps/web/test/collaboration-retry.test.mjs apps/web/test/s09-metadata.test.mjs apps/web/test/run-event-watch.test.mjs
npm run check
```

測試使用隔離的 HTTP/WebSocket server 及記憶體儲存替身，不連正式／共用資料庫。
涵蓋並行名額、Metadata 16／17 條、帳號隔離、工作數與 bytes 回收、token 回補與重連、
慢速持久化期間大量傳送 5,000 則訊息、拒絕後無 ACK、已開始交易、重連恢復及帳號公平排程。
既有協作矩陣涵蓋 1／3／5／10 條連線及 100／500／1,000 個物件。
正式部署下的 512 連線容量、真實 MySQL 壓測、多實例協調及完整瀏覽器操作尚須另行驗收，
不以替身測試宣稱已驗證正式環境容量。
