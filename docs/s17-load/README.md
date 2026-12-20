# S17 未驗收項目複驗

基準為 feature/workflow-collaboration 的 7e1d9c8。使用獨立 Docker Compose 專案、全新資料卷、loopback Nginx 44877、MySQL 44878。依 S14 正式初始化契約建置，未改 Schema 或 Migration。既有 Docker 專案及資料庫未接觸。Docker 建置使用目前分支程式碼。

## Log 實際驗收

實際啟用 Pino／pino-pretty，終端與 journal 都出現 audit.smoke，boardId 以雜湊表示，注入的敏感欄位和值未出現在 JSON。CLI 查詢及匯出得到一筆 178 bytes 資料，清除隔離 journal 後指令回報零檔案。11 項診斷測試通過，涵蓋 24 小時淘汰、2 MB 分片、10 MB 總量、三程序 300 筆競爭、鎖持有者終止復原、重複警告合併與心跳 RTT。Nginx 和後端的實際日誌均存於本機；git ls-files 無原始日誌，git check-ignore 以 /logs/ 或 .tmp/ 排除 journal 和匯出檔。

## 工作流程與效能

[一個 HTTP Request](youbike-1.json)、[兩個 HTTP Request](youbike-2.json)、[三個 HTTP Request](youbike-3.json) 都由既有匯出 API 產生並經既有解析器重新匯入。每個流程包含各區 Filter、保留資料的 Set、Sort、完整 Output、Limit 10 及限量 Output。重跑使用 node docs/s17-load/measure.mjs；--live 才會發出六次公用 GET。

| HTTP 節點 | 本機 fixture wall ms | 真實 API wall ms | 真實執行結果序列化 MB | 真實 CPU ms | 真實 event loop max ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 222 | 1241 | 13.14 | 345 | 69.66 |
| 2 | 243 | 1773 | 14.62 | 358 | 40.96 |
| 3 | 297 | 2915 | 16.10 | 282 | 40.08 |

本機 HTTP 在途峰值為 1。真實資料回應每次約 959 KB，三區完整輸出 218／129／209 筆，各區限量輸出 10 筆。大結果保留前序節點與 lineage，因此 Limit 不會消除原始 HTTP 和中間結果的記憶體負載。

另以四客戶端和約 1 MiB 回應重跑 polling/WS fixture。REST 40 → 16 次，回應 41.95 → 16.78 MB，CPU 1032 → 312 ms，event loop 最大值 28.87 → 31.26 ms，兩次更新觀察延遲 342／330 → 108／112 ms。此為新的一輪 fixture 資料，不能代替正式流量和長期尾端延遲。

## MySQL、代理與斷線

- MySQL 8.4.13 的 S14 Schema、29 張表、45 個外鍵和正式會員 ACL 通過隔離實庫測試。種子資料驗證五帳號及五白板。
- Nginx 1.28 設定檢查通過。三名使用者登入後進入同一限制存取白板，兩位編輯者分別啟動執行，檢視者的執行請求回 403，兩筆完整結果均可讀取，編輯者新增的節點已寫入 MySQL 並同步給檢視者。
- Cloudflare Quick Tunnel 首次未等到可用 HTTP；使用 HTTP/2 重試後，隔離 fixture 的 HTTPS、WSS 訊息及 ping/pong 通過。此測試的公開路由只有無資料庫 fixture，沒有公開 OVERDRIVE 帳號或白板。
- 代理取樣期間，API、Execution 的 journal 各有 93 個 pong，最大 RTT 約 7.30／7.71 ms，無心跳逾時。回收的 Close Code 為 1001。85 個觀察窗的事件迴圈最大約 28.61／28.20 ms，程序 RSS 最高約 121／110 MB。Docker 取樣 API／Execution／MySQL／Nginx 約 57／47／859／12 MiB，CPU 約 1.45／1.56／2.01／0.12%。MySQL 連線失敗 0，累積 InnoDB 列鎖等待 33 次，無證據顯示這些等待造成斷線。
- 現場斷線沒有重現。短時本機與單次公開探測不足以排除現場網路、代理與重負載的組合。未發現可歸因於產品程式的新增缺陷，因此此輪只有驗收腳本、測試資料和報告改動。
- 完整 Node 回歸 552 項，549 通過、0 失敗、3 個預設略過；其中 S14 實庫項目另行啟用並通過。其餘未以本次 S14 庫強行執行舊結構／付款專庫測試。

## 重跑瀏覽器測試

使用獨立且已套用 S14 初始化與測試種子的 Docker 專案。瀏覽器腳本固定使用 loopback 44877，透過環境變數 S17_BROWSER_PASSWORD 提供該隔離庫的種子密碼。執行 node docs/s17-load/nginx-browser.mjs。腳本會在種子白板新增節點與執行流程，因此應使用獨立測試資料卷。正式資料、帳密、原始診斷日誌和暫存 Compose override 不收錄於 Git。

## 95 秒三帳號結果與界線

三個瀏覽器前景帳號各自跨過 Nginx 90 秒讀取期限並收到執行心跳。Yjs 在閒置視窗未關閉，期間固定 REST 輪詢依次為 0／0／0。中斷檢視者執行事件通道後觀察到 HTTP 補查，編輯者仍可修改，檢視者仍收到 Yjs 更新，恢復後收到新的 run.ready，重新載入可讀已儲存白板。實際部署的瀏覽器情境使用小型流程，YouBike 大結果以 Worker／fixture 驗證；高負載的已存在通道隔離案例另外通過 Node 回歸。尚無多小時真實三人或實際 Cloudflare 上的正式會員協作驗收證據。

本機的 Nginx、API、Execution、MySQL 與 Collaboration 測試容器已停止；隔離資料卷留存。沒有改動其他容器。
