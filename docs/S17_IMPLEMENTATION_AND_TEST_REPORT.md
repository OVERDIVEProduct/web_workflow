# OVERDRIVE S17 實作及驗收報告
日期：2026-12-20（台灣）；基準 ed45f996d54c42800f724f4c3bf3f0e192b0333d（第三輪 ZIP）；分支 feature/workflow-realtime-collaboration。

## 結論
原始碼已接續實作 S17 餘項可在隔離環境完成的部分；**不是正式環境全數驗收通過**。原現場斷線根因仍未重現，未將高負載、Cloudflare 或任何單一因素當作已確認原因。未新增資料表、未更動 Migration/SQL、未操作正式或共用 DB、未 Push/PR/merge main。

| 範圍 | 實作與驗證 | 狀態 |
|---|---|---|
| S17-02 Log | 沿用已提交的 Pino、非同步 Worker、同 host 鎖、10MB/2MB/24h；增加 execution stream 開關/中斷與拒權回報、心跳、反壓事件、runId 關聯、WS proxy/Cloudflare header hint 及 logs:query 專測 | 本機可測項完成；跨容器、Windows、代理真實事故未驗 |
| S17-03 基準／重現 | 盤點主線原 450ms 與共享分支 1200/5000ms；實際本機 REST/WS fixture 比較；同時 Yjs+Worker 測試 | 已有負載數據；未重現原現場斷線 |
| S17-04 修正 | 原 Yjs 正式/DEMO gateway 未有獨立於診斷功能的 ping timeout、send 未檢查 bufferedAmount；新增 15s 心跳及慢速 peer 隔離，專測無 pong、17MiB 模擬排隊 | 缺口已修；真實代理及長時間壓力未驗 |
| S17-05 執行 WS | 三個前端輪詢入口改為 RunEventWatch，healthy 停止定時 REST，初次、變更、重連 REST 補查；正常 REST 啟動/取消/結果不改 | 已測 |
| S17-06 通道隔離 | execution 3001 /api/boards/:id/run-events 與 /api/run-events/local，與 Yjs main API 8787 /collab、/demo-collab 分離；只傳事件類型，無完整資料、無 sessionKey 回傳 | 已測 |
| S17-07 穩定／ACL | Origin、cookie session、board:read、metadata feed 撤權、10s ping/pong 和 ACL、30s watchdog、重連 backoff+jitter、有限 frame/連線數；本機 mode/owner key | mock ACL、實際 local API 測過；正式實庫未驗 |
| S17-08 回歸 | 全部可用 Node tests、TypeScript、build；保留編輯者取消、檢視者結果、不同白板隔離 | 本機通過，瀏覽器/實庫未驗 |
| S17-09 效能 | 可重複量測、4 客戶端 REST 40→16；24 sockets/100 updates 壓力專測 | 小型 fixture，非正式吞吐/斷線率 |
| S17-10 交付 | 原 Git 歷史、本機 commit、完整專案與異動 ZIP、操作手冊、PR、接續說明 | 交付，部署驗收尚待完成 |

## 架構及關鍵決策
- WebSocket 是變更通知，不是大結果傳輸；REST 仍是權限與資料權威。run.ready / run.invalidate / run.heartbeat 不含工作流程內容、結果、cookie、sessionKey、其他白板/使用者 ID。
- 既有正式共用結果 revision、執行者 snapshot 過濾、viewer 結果及取消權限不改；本機 owner key 僅在首筆訂閱 JSON 傳送（不放 URL）。正式 socket 只允許 Origin 白名單並以既有 session 驗證，每次通知、定期心跳重新驗證 ACL；撤權或 session 不符關閉，資料畫面清除。
- 離線未 ready、斷線、代理拒絕時 REST 備援原有間隔；WS 恢復停止固定輪詢、重新讀取最新資料。inflight 合併，避免同一 watcher 平行 GET；REST 失敗依原重試/暫停方式。每個 watcher 一條 socket（摘要、執行、詳細最多約三條），每服務 256 / 每板 32，超限仍可備援 REST。
- 真實 DB 存在於 Main API 與 Execution 共用基礎資源；通道隔離不等同 CPU/DB/網路隔離。RunStore 仍 process-local，重啟後結果可能 404；沒有新增持久儲存，不能跨服務重啟恢復已遺失的資料。
- 目前正式及本機執行狀態均改用新 watcher；DEMO 原本使用一次性 HTTP 執行合約，不存在持續 polling，保留之；其他非執行狀態的白板/metadata 輪詢不在本次遷移範圍。
- WebSocket 協作協定及 Yjs durability ACK 不變。心跳/慢速 peer 修復僅作用於 transport，不改 Yjs CRDT 或 graph 規則。緩衝門檻 16MiB（已排隊超過時關閉；可短暫多一個 frame），正常大 frame 不截斷。

## 驗收環境及結果
Linux Node 24.24.0、npm 11.21.3；沿用第三輪已安裝 node_modules。所有服務或 fixture 使用 loopback、隔離暫存、mock repository/ACL，真實 execution offline-development 不開 DB；沒有接觸網路外部服務。Worker HTTP 測試使用注入的 fixture fetch。

- npm run check：PASS（含靜態 DB 合約檢查；非 DB 連線驗收）。
- npm run build：PASS（原有 module directive bundler warning）。
- node --experimental-strip-types --test apps/api/test/*.test.js apps/worker/test/*.test.js：372 tests，369 pass、0 fail、3 skip。
- node --experimental-strip-types --test apps/web/test/*.test.mjs packages/shared/test/*.test.js：181 tests，181 pass、0 fail。
- 合計 553 tests：**550 pass、0 fail、3 skip**。三項 skip 皆 MySQL 真實 DB 測試（實際交易/併發通知；S10 metadata；S14 schema/正式會員 ACL）。
- API/worker 新增專測：實際 execution offline REST start/result + WS ready（直接及實際 Vite proxy）；錯誤 owner 拒絕；24 客戶端與 100 更新合併；origin/跨板隔離/撤權；local session、重連、過期通知；正式 Yjs + Worker 注入 1MB HTTP 結果、白板 durable updates、單獨切斷 execution stream 後仍同步；無 pong與 backpressure；Log 篩選。前端 scheduler 專測健康期無固定輪詢、斷線 fallback、恢復、撤權、inflight 合併與 terminal cleanup。
- 現有 boardRunHandler 測試驗證 A/B/C 獨立角色、完整結果、僅編輯者取消、snapshot 移除及跨板 404；既有 Yjs 正式/DEMO、權限、留言、durability、Worker 節點、映射等回歸同時執行。
- 瀏覽器 Playwright shared-execution：**未執行到頁面**。實際嘗試 CHROME_PATH=/usr/bin/chromium，wrapper exec /usr/lib/chromium/chromium 不存在，exit 127。三瀏覽器帳號 E2E、真實 DOM、實際瀏覽器網路切換不能標 PASS。
- Nginx 配置有 WS upgrade/90s timeout；Docker/Nginx/Windows/Cloudflare 實際部署及 MySQL 8.4 未驗。沒有使用正式 DB。
- git diff --check：交付前執行。

## 明確未完成／後續驗收
1. 現場「Workflow 執行後多人容易斷線」的可重現步驟、實際 Close Code、斷線率/相關事件、基準主線及分支真實執行前中後對照；沒有證據可宣稱原問題已根治。
2. 實庫三帳號（A/B editor、C viewer）、權限撤銷、長時間協作、跨網路及 Nginx/Cloudflare/Windows；真實 proxy timeout/流量、DB pool 壓力、部署重啟、長期高 payload/24+ 使用者壓力。
3. Log 跨容器集中收集及全域配額、代理原始異常、SQL 全量監控與跨 WS 端到端 trace 尚未完成（同 host 仍有統一 journal、雜湊 board/run ID 時間關聯）。原 Log 的強制殺程序/磁碟或鎖壓力極端情況仍可能掉筆；24h 背景清理為一小時週期，手動 collect/query 排除過期。
4. 完整 production E2E 無法替代本機自動測試；正式上線前按 Codex 接續說明執行。測試無通過即不可標示通過。
