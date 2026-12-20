# S17-02 第三輪：輕量化協作診斷

## 操作手冊（Windows PowerShell）
在專案根目錄執行 npm ci。Node 24 建議使用與本輪相同版本。先停止服務，啟用：
```powershell
npm run logs:enable
$env:VITE_COLLAB_DIAGNOSTICS="1"
```
各啟動 Web 的終端機需要 VITE_COLLAB_DIAGNOSTICS=1；也可寫入自己的 .env（不得提交）。後端 logs/.enabled 在下次啟動讀取，OVERDRIVE_DIAGNOSTICS=0/1 可優先覆蓋。使用原本啟動方式，不需另開收集服務。正式會員瀏覽器事件需後端同時啟用；匿名範例僅後端觀測。

| 指令 | 操作 |
| --- | --- |
| npm run logs:enable | 下一次後端啟動開啟 |
| npm run logs:disable | 下一次後端啟動關閉（環境變數 1 仍覆蓋） |
| npm run logs:status | 檢視分片、容量及下次啟用狀態 |
| npm run logs:clear -- --confirm | 停止服務後清除日誌；不得用於其他資料 |
| npm run logs:collect | 整理並產生 .tmp/diagnostics/collaboration.log |
| npm run diagnostics:collect | 同上（舊指令相容） |

發生斷線時，執行 logs:collect 並上傳 .tmp/diagnostics/collaboration.log。
logs/collaboration.log 是最新分片，其餘為 collaboration.log.<數字>；不需要逐份上傳。匯出檔在 .tmp，以免在 logs 內重複占用 journal 配額。匯出檔不是自動清理範圍，使用後可自行刪除。不要上傳完整 .env、資料庫備份、原始工作流程資料或代理原始含憑證的紀錄。

## 保存與穩定性
- 預設 10,000,000 bytes / 2,000,000 bytes / 24 小時。可使用 OVERDRIVE_LOG_MAX_MB、OVERDRIVE_LOG_SEGMENT_MB、OVERDRIVE_LOG_RETENTION_HOURS 調整；同一主機上的所有程序及 CLI 必須使用相同值與同一實際目錄。相對 OVERDRIVE_LOG_DIR 按程序 cwd 解析，因此建議預設或絕對路徑。
- 每程序背景 Worker 批次寫入，主執行緒只建立小型 metadata 並放入有限佇列；同一真實目錄以雜湊衍生 loopback TCP port (20000–44999) 作為 OS 互斥鎖，程序終止時 OS 自動釋放，不用殘留的 mkdir lock。舊 .journal-lock 不再使用。
- 寫入鎖競爭時重試，批次失敗重試；上限 4096 筆待處理，溢出時計數並在後續批次記錄 diagnostics.dropped。正常 shutdown 等待最多 5 秒。極端磁碟故障、強制終止、長時間鎖競爭仍可能造成資料遺失；不是持久訊息佇列。Worker 10 秒無回應重啟，可能出現重複 eventId；收集時去重。
- 容量超限優先淘汰最舊分片；每小時、啟動首批寫入及手動收集進行逐筆過期清理，最長可能有一小時清理延遲。停止服務期間不會背景清理。舊版 PID 分片納入遷移與配額。
- 保存的 journal 檔案合計不超過設定的容量（正常完成寫入後）。逐檔原子置換會暫時產生最多一個分片大小的暫存，且輪替中斷可能短暫重複/超額；下次維護修復，並非跨文件 ACID。非日誌文件、手動匯出、Docker 內部 stdout 日誌不屬於配額。
- 此鎖只保證相同 host/network namespace。不可讓不同 Docker 容器直接共享同一 journal 目錄，尚未導入跨容器聚合；Docker 原本各自 stdout 日誌輪替保留。Port 若被其他程式占用，寫入會重試，容量佇列滿後可能丟失。

## 實際診斷內容
- Pino 10.4.0 / pino-pretty 13.2.0 已增加依賴、更新 lockfile、實際 npm ci 安裝。Worker 寫入 JSON Lines 後顯示 Terminal；若 Pino 載入失敗有 JSON 備援。
- 每 5 秒記錄 CPU、RSS、heap、Event Loop 最大延遲與 API 請求量/累計及最大耗時；慢 API (>1s)、HTTP >=400、未完成請求立即記錄，成功請求一般不逐筆寫入。
- 正式、範例白板 WS 連線、關閉代碼、收訊流量與 bufferedAmount；診斷開啟時每 5 秒有可識別 ping probe，pong RTT，超過 10 秒後下次檢查記 timeout，不依此關閉連線。Yjs sync/update 是接收 frame 統計，不等於成功保存次數。
- 正式會員 Provider lifecycle、重連、網路狀態、背景切換。工作流程 run 狀態、取消請求、節點狀態/耗時/筆數、RunStore 結果容量。
- MySQL 啟動、BoardRepository 慢交易/失敗、Yjs snapshot 異常；ACL session 不一致、拒絕。不是所有 SQL 語句的 profiler。
- HTTP 代理/Cloudflare header 存在以 0/1 記錄（非可信來源認證，不能證明 Cloudflare 是斷線原因）；不收集原始 proxy 日誌、IP 或 URL。Nginx/Cloudflare/Docker 完整診斷需實際部署環境另驗。
- requestId 由後端生成、AsyncLocalStorage 關聯同一 API 的事件，boardId/runId 雜湊可跨服務比對；不是兩條獨立 WS 的端到端 trace。commit 若可由 git 得到則記錄，部署可設定 OVERDRIVE_GIT_COMMIT。
- 異常事件首筆立即、後續相同類別及關聯 ID 在 5 秒內記累計重複數及首末時間。不同 requestId 可能彙總，完整個別 HTTP 異常請求不再保證紀錄。
- 欄位白名單、ID 雜湊、不記錄完整 URL/Token/Cookie/原始 close reason、SQL 訊息、業務 payload。前端回報需原本會員 session、origin 檢查、2 KiB、60/min；前端事件是用戶端回報，非可信證明。雜湊是診斷關聯 ID，不等於匿名化。

## 尚未完成驗收
本輪不修改既有工作流程輪詢/Yjs 通訊協定，不進入 S17-03。未在 Windows、Docker、真實 Cloudflare、Nginx、MySQL 三帳號環境實測；瀏覽器啟動失敗（此環境 chromium binary 不存在）。尚未驗證所有服務崩潰邊界、斷電、跨容器配額、程序強制終止後待寫佇列、完整長時間效能；不能保證診斷完全無損或零負擔。原本多人斷線原因未重現也未修正。見 S17-02_ROUND3_TEST_REPORT.md。
