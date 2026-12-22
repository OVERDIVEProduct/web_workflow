# 協作與工作流程日誌

在專案根目錄的 PowerShell 執行下列指令，再從同一終端啟動服務。

```powershell
npm.cmd run logs:enable
$env:VITE_COLLAB_DIAGNOSTICS = "1"
npm.cmd run logs:status
```

終端會即時顯示診斷事件。本機預設寫入 `logs/collaboration.log` 及輪替分片，保留 24 小時、總量 10 MB、單片 2 MB。排查結束後執行 `npm.cmd run logs:disable`，移除終端的 `VITE_COLLAB_DIAGNOSTICS` 設定並重啟。收集和清理方式見 [S17 操作手冊](S17_LOG_GUIDE.md)。

## 追查斷線

先記下出問題的時間、時區、操作方式及瀏覽器 Network 中的 WebSocket 路徑和關閉碼。用同一份日誌中的白板或執行 ID 雜湊值比對事件。

```powershell
npm.cmd run logs:query -- --event ws.closed --limit 50
npm.cmd run logs:query -- --level warn --limit 100
npm.cmd run logs:query -- --event system.performance --limit 30
```

| 觀察事件 | 如何判讀 |
|---|---|
| `ws.pong`、`ws.heartbeat_timeout`、`ws.closed` | 分開檢查 Yjs 同步與工作流程通知連線。確認 HTTP 備援何時啟用。 |
| `system.performance` | 每 5 秒比較 CPU、RSS、Heap、事件迴圈延遲及 GC。單次高峰無法證明記憶體洩漏。 |
| `database.pool_wait`、`database.pool_acquire_error`、`database.transaction_error` | 區分等候連線逾 250 ms、取得失敗及交易失敗。 |
| `yjs.recovered`、`yjs.snapshot_saved` | 比較重播量與快照水位。重播量不代表整張白板的歷史總量。 |
| `run.status` | 出現 `RUN_RESULT_LIMIT` 時查 RunStore 配額計量。它和程序 Heap、HTTP 傳輸大小各有不同。 |

分享診斷時僅附必要的時間、事件名稱及遮蔽後的數值。不要提交原始日誌、Token、Cookie、連線字串或白板內容。
