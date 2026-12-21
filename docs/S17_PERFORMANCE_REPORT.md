# S17 效能改善比較報告
## 實測方法
執行 `node --experimental-strip-types scripts/diagnostics/benchmark-run-events.mjs`。Linux / Node 24.24.0。兩輪各約 4.5 秒、4 客戶端、同一 RunStore、同 1MiB (1,048,576 bytes) 字串結果，同在約第 1.1、2.5 秒變更。第一輪實際 HTTP GET，使用原 owner 450ms 間隔；第二輪同樣 HTTP API 配合正式實作 WS gateway 與前端 watchRunEvents。並非以原版正式環境或真實 MySQL、瀏覽器、Cloudflare 重跑；只量測 execution read transport fixture。包含初始化 ready 補查、結果 JSON 編碼與解析，不含網路/TLS headers 或 WebSocket framing。

| 指標 | 原輪詢 | WS + REST | 變化 |
|---|---:|---:|---:|
| API requests | 40 | 16 | -60% |
| HTTP body bytes | 41,954,240 | 16,781,696 | -60% |
| WS messages/body bytes | 0/0 | 12/280 | 另加 280 bytes |
| process CPU (包含 fixture client/server) | 986ms | 388ms | -60.65% |
| Max event-loop delay | 33.03ms | 37.72ms | +4.69ms（本次未改善） |
| 首次觀察到變更 1 | 402ms | 111ms | -291ms |
| 首次觀察到變更 2 | 397ms | 112ms | -285ms |
| completed reads | 40 | 16 | -24 |
| duration | 4518ms | 4519ms | 相近 |

可重現的現象：450ms 固定輪詢即使無新結果仍重新 clone、序列化及傳送大型內容；新的 invalidation 只在變更、首次與重連觸發結果補查。**不能由此推論正式環境斷線率降低 60%，event loop 最大值在本次反而增加。** 本次量測為單次小型 fixture，未取多次中位數、p95/p99；CPU 與延遲受機器及測試時序影響。

另有 24 個真實 WebSocket 同時訂閱、100 次同步更新合併為每客戶端 1 次 invalidation 的專測；該測不代表 24 個正式 MySQL/瀏覽器帳號的效能。實際 Worker + 模擬 HTTP 1MB 回應 + Yjs durable sync 併行測試通過，execution socket 人為中斷不影響兩個白板 client 的同步。原現場斷線未重現，無可比較真實斷線率。

後續：以同一隔離 DB、同三帳號、多組 workflow 及網路代理條件，重跑基準與新版本各 3 次以上；收集 close code、斷線/重連時間、API rate、CPU、RSS、event-loop p95/p99、DB pool、Yjs ACK、proxy timeout，並保留實際 log。請勿用正式資料庫。
