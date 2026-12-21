# S17 Log 操作手冊（Windows PowerShell）
## 日常使用
在專案根目錄 `npm ci`（Node 24；保留原 npm scripts）。停止舊服務後：
```powershell
npm run logs:enable
$env:VITE_COLLAB_DIAGNOSTICS="1"
npm run logs:status
```
以原本方式啟動 Web、Main API、Execution、協作服務；Web 啟動終端須帶 VITE_COLLAB_DIAGNOSTICS=1。Terminal 會即時顯示 Pino/pino-pretty metadata。後端寫入共用 logs/collaboration.log 及分片；不用新增 DB 或後台。Linux/macOS 環境變數語法使用 export。

| 指令 | 用途 |
|---|---|
| npm run logs:enable | 下次重啟啟用 |
| npm run logs:disable | 下次重啟停用 |
| npm run logs:status | 查詢狀態、限制及容量 |
| npm run logs:query | 最近 100 筆 JSON |
| npm run logs:query -- --event ws.closed --limit 50 | 查詢某事件 |
| npm run logs:query -- --level warn --limit 100 | 最近警告 |
| npm run logs:query -- --boardId HASH --runId HASH | 依日誌已遮蔽的 ID 查詢（不是原始 ID） |
| npm run logs:collect | 合併日誌到 .tmp/diagnostics/collaboration.log |
| npm run logs:clear -- --confirm | 先停止服務，再清除 |

OVERDRIVE_DIAGNOSTICS=0/1 優先於 enabled 旗標；停用時若有環境變數 1，先移除覆蓋值。預設最近 24h、總 10,000,000 bytes、每片 2,000,000 bytes（容量淘汰時可能少於 24h）；背景逐筆清理每小時、collect 即時整理、query 不顯示過期。停止服務期間無定期清理。跨程序鎖僅同一網路 namespace、同一目錄。不可直接讓不同 Docker containers 共享 journal；原 stdout 輪替不納入 10MB。匯出檔不納入 logs 限額，使用完可刪除。

## 斷線重現時
1. 開啟兩個編輯者及檢視者（測試帳號）。先確認 Yjs 正常。
2. 記下開始時間、操作類型、workflow 是否執行/結果筆數、使用本機或代理；不記錄業務內容或金鑰。
3. 執行流程、觀察另兩人白板是否斷線與完整結果。若斷線，重連前後都保留。
4. 執行 npm run logs:collect，提供 .tmp/diagnostics/collaboration.log；另外提供瀏覽器畫面及時間（先遮蔽敏感資料）。不必逐份上傳分片。
5. 查找 run.queued、run.status、run.node、ws.closed（kind:run/board/demo）、ws.heartbeat_timeout、ws.backpressure、run.stream_fallback、run.stream_ready、run.stream_denied、acl.denied、api.response、system.performance 等；比對雜湊 boardId/runId 及時間。同時看 Yjs 與執行通道，不可把某時間接近視為因果。
6. 若代理中斷：另記 proxy 啟停與錯誤時間，不上傳原始含 token/cookie/full URL 的日誌。若實庫異常，看已接線 BoardRepository/ACL 的事件，但目前非所有 SQL profiler。

Log 只包含白名單及雜湊識別，不寫原始 payload/Token/Cookie；哈希並非完全匿名化，請仍注意分享範圍。前端回報 opt-in、需會員 session、來源驗證，匿名本機/DEMO 不提供同等瀏覽器遙測。詳見上一輪保留的 S17-02_DIAGNOSTICS.md；該文件為歷史版，WebSocket 新機制以本手冊為準。
