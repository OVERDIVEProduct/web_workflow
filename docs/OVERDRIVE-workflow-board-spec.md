# OVERDRIVE 白板與工作流程技術規格書

| 文件屬性 | 內容 |
| --- | --- |
| 適用版本 | V4.1.1 RC |
| 更新日期 | 2026-12-08 |
| 文件類型 | 系統技術規格書 |
| 適用模組 | 白板管理與工作流程 |

## 文件目的

本文件定義 OVERDRIVE 白板與工作流程模組的系統架構、功能規格、資料模型、執行機制、介面契約及驗收標準，作為系統開發、功能整合、測試驗證與後續維護之依據。

## 文件範圍

- 白板管理與生命週期
- 資料模型與資料持久化
- 工作流程引擎與節點執行機制
- 節點參數設定與資料映射
- Expression、Item Linking 與 Pin Data
- 執行紀錄與快取管理
- 白板資料匯入與匯出
- 多人協作與資料同步
- 白板存取控制
- API 介面契約
- 資料庫初始化與版本升級
- 系統部署與驗收標準

## 模組整合邊界

帳號驗證、團隊管理、專案管理及留言模組，僅定義與白板及工作流程相關之整合介面、資料交換及存取控制契約；各模組的獨立業務邏輯與資料儲存規格不屬於本文件範圍。

版面、色彩及元件樣式沿用 [頁面規格](./page-typesetting.md)、[介面樣式規格](./OVERDRIVE-style-spec.md) 與 [介面實作規格](./OVERDRIVE-codex-spec.md)。

## 1. 系統架構

### 1.1 技術及責任分層

| 層級 | 技術 | 責任 |
| --- | --- | --- |
| Web | React 19、TypeScript、Vite、`@xyflow/react` | 白板畫布、節點設定、資料檢視、使用者操作及儲存狀態 |
| 主 API | Node.js ESM、原生 HTTP、mysql2 | 白板管理、Session、ACL、資料持久化及 WebSocket Gateway |
| Execution API | Node.js 原生 HTTP | 執行請求、快照驗證、執行取消及 Run 查詢 |
| Worker Engine | Node.js、模組化節點執行器 | Graph 驗證、執行規劃、循序排程、資料處理及來源追蹤 |
| Collaboration | Yjs、y-protocols、WebSocket | CRDT 文件同步、Awareness 及持久化確認 |
| Shared | JavaScript ESM、TypeScript 宣告檔 | Expression、條件規格、資料格式、釘選及 ID 重建等共用契約 |
| Storage | IndexedDB、MySQL、程序記憶體 | 本機文件、正式文件、暫存執行結果 |

```mermaid
flowchart TD
  UI[React 白板與節點設定] --> MODE{白板模式}
  MODE -->|Demo / Local| IDB[(IndexedDB)]
  MODE -->|Server| ACL[Session 與 Board ACL]
  ACL --> ROOM[Yjs Room]
  ROOM --> TX[Graph 與 Yjs 交易]
  TX --> DB[(MySQL)]
  TX --> ACK[持久化確認]
  ACK --> UI
  UI --> EXEC[Execution API]
  EXEC -->|正式白板| DB
  EXEC --> ENG[Worker Engine]
  ENG --> RUN[Run Store]
  RUN --> VIEW[Data Viewer]
```

正式白板以 MySQL 已提交的 Graph 及 Yjs 狀態為持久化依據；React Flow 為互動投影。執行結果不是白板內容，不寫入白板資料表。現行協作架構採單一伺服器程序管理 Room，未提供跨程序分散式 Room 或持久化 Run History。

### 1.2 程式模組

| 路徑（相對專案根目錄） | 職責 |
| --- | --- |
| `apps/web/src/features/workflow/` | 白板狀態、管理、編輯與儲存 |
| `apps/web/src/features/workflow/nodes/` | 九種節點的定義、設定元件與共用映射 |
| `apps/web/src/features/workflow/components/node-config/` | INPUT / PARAMETERS / OUTPUT、上游資料選擇 |
| `apps/web/src/features/workflow/components/data-viewer/` | Schema、Table、JSON 及欄位拖曳 |
| `apps/web/src/features/workflow/collaboration/` | Yjs 客戶端、同步與確認狀態 |
| `apps/api/src/boardModules/` | 白板 API、服務層、Repository、ACL、協作及執行快照 |
| `apps/api/src/executionServer.js` | 執行 API 與執行模式路由 |
| `apps/api/src/runStore.js` | Run 生命週期、隔離、容量及保留期限 |
| `apps/worker/src/` | Engine、Scheduler、規劃、來源追蹤及節點執行器 |
| `packages/shared/src/` | 跨前後端資料與驗證契約 |
| `mysql/` | 資料表及增量 Schema |

## 2. 白板模式與生命週期

### 2.1 模式判定

| 模式 | 識別 | 持久化 | 執行 | 即時共編 |
| --- | --- | --- | --- | --- |
| Demo | 固定 `demo` | 瀏覽器 IndexedDB | 本機或公開執行 API | 不支援 |
| Local | 本機清單確認的 `storage: local`；新建通常為 `local-<UUID>` | 瀏覽器 IndexedDB | 本機或公開執行 API | 不支援 |
| Server | `board-<UUID>` 或未被確認為本機白板的識別 | MySQL 與 Yjs | 授權後使用 Board Execution API | 支援 |

`boardState.ts` 負責模式判定。未知白板連結、伺服器白板及授權失敗不得自動降級為 Local；本機快取及瀏覽器清單不得作為正式白板授權來源。模板預覽不得執行工作流程。

### 2.2 管理契約

- Demo 為獨立示範文件；可恢復預設或另存本機白板，不覆蓋其他文件。
- Local 白板可建立、重新命名、編輯、移出清單、匯入及匯出；不需會員登入。建立時須使用獨立 ID，重複 ID 不得覆蓋已有文件。
- Server 白板的清單、內容、名稱與刪除狀態由 Board API 管理；只有確認伺服器回應成功後才更新正式清單。過時的清單請求不得覆蓋較新的操作結果。
- Server 刪除採 `deleted_at` 軟刪除，並關閉該白板協作連線；不是永久刪除歷史。Local 從清單移除時保留本機文件作為備份。
- 本機文件登入後可主動另存為正式白板；須先確認本機儲存成功，再建立新 Board ID 及模組，保留原始本機文件。登入／登出不自動轉移或清除本機文件。
- 正式個人白板建立、匯入及重新命名採服務層名稱驗證；React Flow 白板匯入名稱上限 120 字元。底層 `boards.name` 欄位容量為 255 字元，不等同所有業務入口的名稱上限。

## 3. 資料模型與持久化

### 3.1 Graph 結構

| 欄位／概念 | 定義 |
| --- | --- |
| `id` | WorkflowDocument 識別；正式白板執行使用已提交的 Workflow 識別 |
| `nodes` | 節點或畫布物件；包含 ID、type、position、data 及設定 |
| `edges` | 連接線；以 source、target 及 handle 識別連接對象與端口 |
| `groups` | 群組資料及其物件參照 |
| `canvas` 模組 | 畫布物件（包含便條紙、文字與形狀的既有物件表示）、涉及 Canvas 物件的連接線與群組 |
| `workflow` 模組 | 可執行節點、Workflow 節點間連接線與相關設定 |
| `references` | 匯出格式的跨模組連接參照 |

Graph 須維持唯一物件識別、合法群組參照、有效連線及正確模組歸屬；執行前另行驗證可執行子圖、Trigger、端口及循環依賴。選取、拖曳及縮放中的暫態欄位不得視為本機持久化業務資料。

### 3.2 本機持久化

| 項目 | 規格 |
| --- | --- |
| 資料庫 | IndexedDB `overdrive-local-boards`，版本 1 |
| Object Store | `documents`，主鍵 `id` |
| 資料內容 | `id`、`nodes`、`edges`、`groups` |
| 自動儲存 | 修改後 500 ms debounce |
| 手動儲存 | Ctrl+S 提交目前文件，等待實際交易結果 |
| 一致性 | 同一分頁以 Board ID 串行寫入；重新載入等待已排隊寫入完成 |
| 舊資料 | 在沒有 IndexedDB 文件時，允許從既有 `overdrive:workflow:<id>` 或舊快照恢復，保留原始備份 |
| 錯誤處理 | 格式損壞、交易中止或容量錯誤應明確失敗，不以空文件覆蓋原資料 |

`localStorage` 用於白板清單、偏好或舊版備份；不是現行本機 Graph 的主要儲存來源。瀏覽器 Origin 不同時資料不共用；清除網站資料會影響本機文件。跨分頁同時編輯尚無互斥鎖，應避免同時修改同一張 Local 白板。

### 3.3 MySQL 資料關係

```mermaid
erDiagram
  user_accounts ||--o{ boards : creates
  boards ||--o{ board_modules : contains
  boards o|--o| workflows : associates
  boards ||--o| board_yjs_snapshots : snapshots
  boards ||--o{ board_yjs_updates : journals
  boards ||--o{ board_guest_invites : invites
  board_guest_invites ||--o{ board_guest_grants : grants
  anonymous_sessions ||--o{ board_guest_grants : redeems
```

| 資料表 | 主鍵／關鍵欄位 | 職責 |
| --- | --- | --- |
| `boards` | `id`、`project_id`、`created_by_user_id`、`name`、`metadata_json`、`revision`、`deleted_at` | 白板識別、擁有者、設定、版本、生命週期 |
| `board_modules` | `(board_id, module_type)`、`schema_version`、`revision`、`data_json` | 模組資料；Canvas 採通用模組儲存 |
| `workflows` | `id`、唯一 `board_id`、`graph_json`、`schema_version`、`revision`、`updated_by_user_id` | Workflow 模組的 Graph；相容既有未關聯 Board 的 Workflow |
| `board_yjs_snapshots` | `board_id`、`revision`、`through_update_seq`、`state_update`、`state_vector` | Yjs 二進位快照與已涵蓋的 Journal 序號 |
| `board_yjs_updates` | `update_seq`、`board_id`、`update_hash`、`update_data` | 增量更新；`(board_id, update_hash)` 唯一約束 |
| `anonymous_sessions` | `id`、`token_hash`、`display_name`、`color`、到期／撤銷欄位 | 匿名協作身分，不等同會員帳號 |
| `board_guest_invites` | `id`、`board_id`、`token_hash`、`expires_at`、`revoked_at` | 個人正式白板邀請 |
| `board_guest_grants` | `(board_id, invite_id, anonymous_session_id)` | 連結白板、有效邀請與匿名 Session |

`project_id` 為保留的專案關聯欄位，不表示團隊／專案 ACL 已完成。一般個人正式白板的 `created_by_user_id` 必須指向有效會員；僅明確啟用匿名開發模式並套用專用 SQL 時，允許該欄位為 NULL，不製造虛假會員 ID。

### 3.4 正式白板儲存及恢復

1. 驗證 Session、Origin、Board ACL 與 Room 有效性。
2. 將收到的 Yjs Update 套用至候選文件，產生 Graph 投影並驗證資料。
3. 在同一白板的串行佇列及資料庫交易內，檢查權限與版本，保存 Graph、Yjs Journal 及必要的快照狀態。
4. 資料庫成功提交後，才套用至伺服器正式 Room 並廣播修改；持久化確認回傳 Revision 等確認資訊。
5. 載入時讀取 Snapshot 及其後的 Journal，重建文件並核對 Graph 投影。不一致時阻止錯誤的資料寫入，要求恢復或重新連線。

Yjs 增量以 SHA-256 雜湊及資料庫唯一約束協助重送去重。正常正式白板編輯由協作寫入路徑管理；相容的 REST Graph PUT 仍需 `moduleRevisions`，不得與協作 Room 無條件相互覆蓋。

同步完成與持久化完成為不同狀態。只有持久化確認成功才可顯示已儲存；斷線、未確認或交易失敗須保持未儲存／錯誤狀態。持久化確認逾時為 15 秒，觸發重新連線，未確認資料保留於目前文件及備份流程；不保證瀏覽器關閉後仍可恢復所有未提交修改。

## 4. 身分與授權

### 4.1 存取控制矩陣

| 操作 | Demo / Local 使用者 | 正式個人白板擁有者 | 有效受邀匿名編輯者 | 未授權使用者 |
| --- | --- | --- | --- | --- |
| 開啟／編輯自己的本機文件 | 允許 | 允許 | 允許 | 允許使用自己的本機文件 |
| 建立個人正式白板 | 需登入 | 允許 | 不允許 | 不允許 |
| 讀取指定正式白板 | 不適用 | 允許 | 允許 | 拒絕 |
| 修改指定正式白板 | 不適用 | 允許 | 允許 | 拒絕 |
| 正式白板執行及 Run 查詢 | 不適用 | 允許 | 拒絕 | 拒絕 |
| 正式白板重新命名／刪除 | 不適用 | 允許 | 拒絕 | 拒絕 |
| 正式白板邀請及撤銷 | 不適用 | 允許 | 拒絕 | 拒絕 |

權限由伺服器 Adapter 判定；`personalBoardAcl.js` 僅涵蓋 `project_id IS NULL` 的個人白板及有效訪客授權。非擁有者的正式會員、團隊與專案白板不預設取得權限。前端操作隱藏僅為介面提示，不可取代後端 ACL。缺少必要 Adapter 時應拒絕正式存取或執行（fail closed）。

### 4.2 匿名協作與開發模式

- 一般匿名 Demo／Local 不需要建立資料庫 Session；正式個人白板訪客須先兌換有效邀請。
- `overdrive_anon` 使用隨機 Token、HttpOnly、SameSite=Lax；HTTPS 情境使用 Secure。資料庫保存 Token 雜湊而非明文；Session 滾動期限 30 日、絕對期限 90 日。
- 個人正式白板邀請有效期 7 日；撤銷時阻止後續寫入並關閉受邀連線。已合法提交的內容不因撤銷而移除。
- 匿名開發模式僅於明確設定 `OVERDRIVE_ANONYMOUS_DEV=1` 且開發環境條件符合時啟用；外部入口需明確 Origin 與允許 IP。不作為正式授權替代方案。
- 會員與訪客身分均來自已驗證 Session，不信任客戶端傳來的姓名、角色或 ID。正式執行的 Run 歸屬包含 principal kind、principal ID 與 Board ID。

## 5. 工作流程執行

### 5.1 執行方式

| 模式 | 契約 |
| --- | --- |
| Execute Workflow | 從指定 Manual Trigger 開始，依合法有向圖執行可達節點 |
| Execute To Here | 規劃 Trigger 至目標節點的依賴範圍；可重用符合來源、設定及釘選狀態的上游成功結果，不執行目標後方節點 |
| Execute Step | 單節點執行，接受指定節點設定與有效輸入；不自動排程下游。正式白板設定由資料庫快照取得 |

Worker 循序執行 task queue。不同上游分支到達同一節點時分別形成 Node Run，不隱式合併陣列。無資料輸出時不將其他端口資料替代為 Main。執行前驗證 Trigger、節點、端口、連線及循環；失敗不得產生誤導的成功結果。Output 為終端節點。

### 5.2 正式白板快照

正式執行入口須等待持久化確認，送出 `expectedVersion: { boardRevision, workflowRevision }`；服務端在交易內讀取已提交的 Workflow，核對版本及執行權限。不得接受客戶端 Graph 或 node 設定作為正式白板執行依據。Revision 不符回傳 HTTP 409 `EXECUTION_REVISION_CONFLICT`，由使用者確認最新內容再執行，不自動改用新版本重跑。

本機／公開執行使用請求內的 Graph；正式 Step 可接受合法 `inputItems`，但不能接受偽造的歷史 Item Linking 作為可信來源。需要跨節點來源時使用 Execute To Here 或 Execute Workflow。執行中的快照與後續白板修改相互獨立。

### 5.3 九種節點

| 節點（type） | 設定／輸入 | 輸出及規則 |
| --- | --- | --- |
| Manual Trigger (`manualTrigger`) | `initialItems`：JSON 物件或物件陣列 | Main；預設一筆空物件，空陣列有效，非法格式或超限拒絕 |
| HTTP Request (`httpRequest`) | URL、Method、Query、Headers、JSON Body、Timeout、Fixed / Expression | Main；逐筆 INPUT 請求，正規化回應；單筆失敗須保留錯誤來源 |
| Filter (`filter`) | 型別化條件、AND / OR | Main 為 Kept；Discarded 僅結果檢視，不提供連接線端口 |
| IF (`if`) | 型別化條件、AND / OR | True / False 各自輸出，依每筆資料判定 |
| Set (`set`) | 欄位名稱、Fixed / Expression、Remove、Keep Other Fields | Main；建立、更新或移除欄位；不直接修改上游物件 |
| Sort (`sort`) | 一或多個欄位路徑、asc / desc | Main；依設定順序比較，數字採數值比較，其餘採字串比較；保留 Item 關聯 |
| Limit (`limit`) | 非負整數 `count`、First / Last | Main；每一 Node Run 分別保留指定筆數；0 為空，超過來源筆數不補資料 |
| Split Out (`splitOut`) | 有效陣列路徑、Include Other Fields | Main；每個陣列元素形成一筆資料，非陣列報錯；保留來源關聯 |
| Output (`output`) | INPUT | 終端；顯示輸入資料，不發出下游資料 |

Split Out 在保留其他欄位時以陣列元素取代原指定路徑；不保留時，物件元素直接成為 JSON 物件，其他元素包裝於 `value`。空陣列不產生資料；`0`、`false`、`null` 不得因 truthiness 判斷被忽略。

Filter 與 IF 共用條件規格，但不得共用相同的實體輸出端口配置。舊 Filter 的 Discarded／錯誤分支連線應提示修正，不能默默刪除或轉換成有效執行連線。

### 5.4 條件設定

條件共用契約位於 `packages/shared/src/conditionConfig.js`（版本 2）。條件值區分 literal、path、expression；運算子須依資料型別驗證，單元運算子不需要右運算元。支援存在、空值、相等及各型別專屬運算。

| 型別 | 專屬比較 |
| --- | --- |
| String | 等於、不等於、包含、開頭、結尾及否定條件；支援大小寫選項 |
| Number | 等於、不等於、大於、小於及含等號比較 |
| DateTime | 相等、不相等、之前、之後及含等號比較 |
| Boolean | True / False、相等、不相等 |
| Array | 包含／不包含 scalar、長度比較 |
| Object | 存在／不存在、空／非空 |

條件型別、運算子與右值格式由前後端共用規格驗證，不以字串外觀推斷所有 JSON 型別；非法條件回報具體設定錯誤。

### 5.5 HTTP Request 安全及限制

- 僅允許 HTTP(S) URL，不允許內嵌帳密、localhost、私有／保留位址；連線時檢查 DNS 解析結果，避免先驗證後重新解析。拒絕重新導向及不可信 Host 等連線控制 Header。
- 本機與正式執行使用 `HTTP_ALLOWED_HOSTS` 白名單；公開執行可對外部公開主機執行 GET，但仍受網路位址安全驗證、公開資料限制及容量限制。
- 公開模式僅允許 GET，不接受啟用 Request Body，Headers 需為陣列格式；欄位或條件陣列最多 16 項，不使用 Pin Data。這不是對所有 Header 內容的安全審查；不得使用匿名訪客權限繞過正式執行 ACL。
- POST、PUT、PATCH、DELETE 等具有外部寫入風險的正式／本機執行，須明確 `confirmWrites: true`。確認不代表能撤回已發出的外部操作；GET 也不保證外部服務一定沒有副作用。
- HTTP 單次逾時預設 30 秒、允許範圍 1–60 秒；回應上限 5 MiB。整體流程另受 Worker 執行逾時限制。HTTP 錯誤、無效 JSON、超時及取消依真實結果回報。

## 6. Expression、Item Linking 與 Pin Data

### 6.1 Expression 語法

以下為支援的路徑型 Expression 範例（節點 ID 為示意）。

```text
{{ $json }}
{{ $json.price }}
{{ $json.products[0].title }}
{{ $json["product-name"] }}
{{ $run.id }}
{{ $node["http-001"].item.json.batch }}
{{ $node["if-001"].first("true").json.price }}
{{ $node["if-001"].last("false").json.price }}
{{ $node["http-001"].all("main").json.price }}
```

單一完整 Expression 保留結果型別；嵌入文字的 Expression 依字串插值處理。Fixed 模式即使內容含 `{{ ... }}` 也不得解析為 Expression。支援引號欄位名、陣列索引；不執行任意 JavaScript、函式或原型鏈存取。前端預覽與 Worker 使用共用 `packages/shared/src/expression.js`。

### 6.2 Item Linking

資料項目以 JSON 與執行識別表示。`itemId` 和 `lineage` 追蹤來源；來源參照包含 `workflowId`、`runId`、`nodeRunId`、`nodeId`、`outputPort`、`itemId`。排序、拆分、篩選及快取沿用須維持可驗證的來源關聯；新執行的資料物件與歷史 Run 不共用可變參照。

- `.item` 只取得目前資料所關聯的唯一來源項目；缺少或存在歧義時報錯。
- `.first`、`.last`、`.all` 依已驗證的相關 Node Run 與輸出端口解析；多端口時明確指定端口，不使用任意最新 Run。
- Filter Discarded 不得作為跨節點 Expression 的資料來源。
- 上游快取只從同一 Workflow、相容的設定及釘選狀態的成功 Run 重用；配置變更時相關下游失效。

### 6.3 Pin Data

釘選資料格式版本 1，包含 `outputItemsByPort`、`sourceRunId`、`pinnedAt`；保存有效的 JSON Item 陣列與端口。單一節點上限 256 KiB、整體 Workflow 512 KiB、單一釘選集合最多 10,000 筆。釘選重播重新建立執行識別，不沿用舊 Run 的不可信來源。公開執行不使用釘選資料；匯出預設排除，使用者可選擇包含。

## 7. Data Viewer 與參數映射

### 7.1 節點設定面板

INPUT、PARAMETERS、OUTPUT 分離。INPUT 瀏覽與實際執行 INPUT 是不同概念：選擇上游 Run 或端口僅改變資料檢視及映射來源，不直接替換執行輸入；OUTPUT 僅顯示選定節點的執行結果，不受 INPUT 選單切換而更換。

上游選擇以 Workflow Run、Node Run、來源連線／端口及距離為依據，保留 IF True／False、零筆資料、未執行及過期資料的差異；缺少精確資料不得自行改選最新 Run。修改參數後歷史結果可保留供檢視並標記 Stale，不當作目前設定已成功執行的證明。

| 檢視模式 | 規格 |
| --- | --- |
| Schema | 欄位結構、型別、範例及巢狀索引；最多採樣 200 筆、每陣列 25 項、深度 12 |
| Table | 同一選取 Run／Port 的篩選結果、欄位聯集及分頁；保留缺值、空值和布林值差異 |
| JSON | 與 Table 共用相同篩選與分頁資料；複製原始 JSON，不包含輔助索引標示；超過 150,000 字元時使用純文字顯示 |

檢視偏好（模式、分頁大小、密度、面板寬度）在瀏覽器保存，INPUT 與 OUTPUT 分離。Schema 為有界資料概覽，不宣稱已完整掃描全部資料；搜尋及 Table 欄位以選定結果為基礎。

### 7.2 Key／Value／Index 直接映射

| 拖曳來源 | 目標行為 |
| --- | --- |
| Key 或陣列 Index | 建立可驗證的欄位路徑／Expression |
| Value | 保留實際 JSON 型別的 Fixed 值；HTTP 字串／JSON Body 依目標格式序列化 |
| 其他上游節點的 Key | 建立符合來源的跨節點 Expression（需有效來源與關聯） |

拖曳採可辨識的 Key、Value、Index 操作區及提示，不依賴 Alt 修飾鍵；Schema／Table／JSON 使用同一映射契約。重複拖曳可替換既有值，清除操作應可恢復空白設定，映射操作納入欄位編輯歷史。過期或不匹配的拖曳來源應拒絕。

| 節點 | 支援目標 | 額外限制 |
| --- | --- | --- |
| Filter / IF | 條件左值、右值等資料欄位 | 遵守條件型別與運算子契約 |
| Set | 欄位名稱、值 | 名稱為合法文字，值可 Fixed／Expression |
| Sort | 排序欄位路徑 | 只接受實際 INPUT 或直接上游 Key，不接受任意跨節點 Expression |
| Limit | 筆數 | 只接受非負整數 Value 作為 Fixed 值 |
| Split Out | 陣列欄位路徑 | 只接受實際 INPUT／直接上游的陣列 Key |
| HTTP Request | URL、Query、Header、Body | URL 為文字；名稱及值依目標驗證，Body 依 JSON 規格 |

Manual Trigger 與 Output 不屬於七種參數拖曳映射節點。共用入口為 `nodes/shared/parameterMapping.ts`、`MappingTarget.tsx`、`inputFieldDrag.ts` 及 `MappableField.tsx`。

## 8. Run Store 與執行限制

### 8.1 生命週期

`queued → running → success / failed / cancelled`。終止狀態不可被晚到更新覆寫。Run 結果包含 Workflow 識別、Node Runs、時間及狀態；正式 Run 另包含快照版本。取消使用 AbortController；逾時屬失敗，不應顯示成正常成功。網路查詢失敗不是執行失敗，前端可重試並保留原 Run ID。

Run Store 為程序記憶體，依 scope 隔離。Local／Public 的執行 Session 以分頁 `sessionStorage` 及 `X-Execution-Session` 辨識；正式 Board Run 以已驗證會員／匿名開發身分及 Board ID 辨識。不同 scope 不得查詢、取消或重用彼此的 Run。每次正式 Run 讀取及取消均重新驗證執行權限。

| 限制 | Local | Server | Public |
| --- | ---: | ---: | ---: |
| Run 保留期限（完成後） | 30 分鐘 | 30 分鐘 | 5 分鐘 |
| Store 最大 Run 數 | 64 | 64 | 8 |
| 最大同時執行數（含 Step） | 8 | 8 | 2 |
| Store 總容量（bytes） | 64,000,000 | 64,000,000 | 16,000,000 |
| 單一 Run 結果容量（bytes） | 8,000,000 | 8,000,000 | 8,000,000 |
| Run/Step JSON 請求上限（bytes） | 1,000,000 | 128,000 | 128,000 |

另有 Worker 全域 500 tasks、10,000 Items、60 秒逾時限制；公開 Graph 最多 12 節點、24 連線。歷史查詢最多 10 個結果並受容量限制；可回收已完成 Run，不能以回收活動 Run 取得容量。服務重啟後 Run 結果不保留，目前沒有啟動請求冪等鍵。前端輪詢暫時失敗採退避（最多連續 5 次後停止自動查詢）；同分頁可用保存的活動 Run ID 恢復查詢。

## 9. 白板 JSON 匯入與匯出

| 屬性 | 規格 |
| --- | --- |
| Format | `overdrive.board` |
| Schema Version | `1` |
| 模組 | `canvas` 與 `workflow`，各版本 `1` |
| 封裝欄位 | `format`、`schemaVersion`、`exportedAt`、`board`、`modules`、`assets`、`references` |
| 檔案上限 | 8 MiB（UTF-8 bytes），HTTP 匯入 envelope 額外允許 64 KiB |
| 匯入結果 | 新白板及新物件 ID，不覆蓋來源 |
| 預設排除 | Run History、Session／Token、留言、Pin Data（釘選可選擇包含） |

匯出由目前模式的權威 Graph 產生；正式白板讀取已提交的資料，不以未確認的客戶端文件替代。匯出過程移除可辨識的敏感設定，包括特定 Header、Query 及 Token 特徵；不能保證辨識任意文字中的所有秘密，使用者仍須審查檔案。格式化輸出超過上限時改用精簡 JSON；精簡後仍超限則拒絕匯出。

匯入前驗證格式、版本、容量、設定、群組、模組與參照。使用 `packages/shared/src/boardGraphRemap.js` 統一重建物件 ID、連線、群組及可執行 Expression 中的 Node ID；一般名稱、便條紙及 Fixed 字串即使與舊 ID 相同也不得改寫。正式匯入於同一交易建立 Board、模組與初始 Yjs Snapshot，任何一步失敗須回滾。

## 10. 多人協作及整合邊界

正式白板使用 `/collab/overdrive-<boardId>` 進入對應 Yjs Room。每次握手須確認 Session、白板存取權限、Room 狀態；房間載入後再次核對權限。Awareness 僅保存暫態游標、名稱及在線狀態，不作為正式資料或授權依據。每條連線有獨立 Awareness 身分，不允許冒用其他連線 Client ID；伺服器自身不得顯示為協作者。

同一 Room 可並行新增物件、連線、群組及修改設定；採 Yjs CRDT 合併。Undo／Redo 限定自身本地 transaction origin 的操作，不直接撤銷其他使用者的獨立操作。對同一欄位的並行修改遵循現有 CRDT 資料粒度，不保證每個設定內部欄位皆能逐欄合併。

撤銷、Session 失效、白板刪除時停止後續操作；每 60 秒重新驗證 Session／ACL，已知撤銷或刪除可主動關閉連線。佇列中的更新開始前再次確認連線與權限；不承諾回滾已提交交易。連線暫時中止可重連並同步，權限失效不得以無限重連繞過。

留言維持主線 `commentThreads` 共用資料結構，不新增專屬 SQL 或 REST API。完整正式 Y.Doc 的持久化可能連帶保存留言；本機留言目前僅在當前頁面暫存，不包含於 IndexedDB Graph 或 JSON 移轉。留言持久化的最終業務契約不在本文件範圍內。帳號、團隊及專案模組透過既有 Session 與 ACL Adapter 整合，不由白板模組另行定義其業務規格。

## 11. API 契約摘要

以下路徑為現行實作摘要，詳細欄位與錯誤依對應 Handler 驗證；未列出的帳號及其他組員業務 API 不在本文件範圍。

### 11.1 白板管理（主 API）

| Method | Path | 作用 |
| --- | --- | --- |
| GET | `/api/boards` | 授權白板清單；支援 `projectId` 查詢參數，個人 ACL 不提供專案白板 |
| POST | `/api/boards` | 建立正式白板 |
| GET | `/api/boards/:boardId` | 取得 Board、Graph、`moduleRevisions` |
| PUT | `/api/boards/:boardId` | 相容 Graph 更新；必須提供 `graph` 與 `moduleRevisions` |
| PATCH | `/api/boards/:boardId` | 以 `name` 重新命名 |
| DELETE | `/api/boards/:boardId` | 軟刪除並關閉協作 Room |
| GET | `/api/boards/:boardId/export` | 匯出；`includePinnedData=true` 可選擇包含釘選 |
| POST | `/api/boards/import` | 以 `document`、選用 `targetProjectId` 匯入新白板；仍受 ACL |
| POST / DELETE | `/api/boards/:boardId/guest-invite` | 建立邀請／撤銷白板邀請 |
| POST | `/api/boards/:boardId/guest-redeem` | 以 `token` 兌換匿名編輯授權 |
| POST | `/api/auth/anonymous-session` | 明確授權的匿名開發入口 |

### 11.2 執行（Execution API）

| Method | Local Path | Public Path | Server Path |
| --- | --- | --- | --- |
| POST | `/api/runs` | `/api/public/runs` | `/api/boards/:boardId/runs` |
| GET | `/api/runs/:runId` | `/api/public/runs/:runId` | `/api/boards/:boardId/runs/:runId` |
| GET | `/api/runs/history` | `/api/public/runs/history` | `/api/boards/:boardId/runs/history` |
| POST | `/api/runs/:runId/cancel` | `/api/public/runs/:runId/cancel` | `/api/boards/:boardId/runs/:runId/cancel` |
| POST | `/api/steps` | `/api/public/steps` | `/api/boards/:boardId/steps` |

- Local／Public Run 送出 `graph`、`triggerId`、`sessionKey`（與 Header 相符），選用 `targetNodeId` 及 `confirmWrites`；History 以 `workflowId` 查詢。Local／Public Step 送出 `node`、`inputItems`。
- Server Run 送出 `expectedVersion`、`triggerId`、選用 `targetNodeId`、`confirmWrites`；Server Step 送出 `expectedVersion`、`nodeId`、`inputItems`、選用 `confirmWrites`。伺服器拒絕請求內 `graph` 或 `node`。
- 建立 Run 為非同步處理，查詢結果依 Run ID；Step 在請求內返回執行結果。取消不保證外部 HTTP 副作用可以撤回。

### 11.3 錯誤及狀態處理

| HTTP Status | 語意 |
| --- | --- |
| 400 | 格式、Graph、節點、參數或必要版本無效 |
| 401 | 缺少有效 Session |
| 403 | 來源或資源操作未授權 |
| 404 | 資源不存在、已刪除、Run 不存在或無法取得 |
| 405 | 不支援的 HTTP Method |
| 409 | Revision 衝突或外部寫入確認需求 |
| 413 | 請求、檔案或結果大小超限 |
| 429 | 執行容量不足 |
| 503 | 必要服務、ACL Adapter 或持久化不可用 |

正式白板的權限及持久化失敗不可降級為本機成功。API 以 UTF-8 位元組讀取 JSON，拒絕無效 UTF-8／JSON 與超限資料，避免繁體中文或 Emoji 跨 HTTP chunk 損壞。

## 12. 環境與部署契約

| 服務 | 預設 Port |
| --- | ---: |
| Web（Vite） | 5173 |
| 主 API 與正式白板 WebSocket | 8787 |
| Execution API | 3001 |
| MySQL | 3306 |

使用 npm workspace、Node.js ESM；Windows 建議沿用 Node.js 24。套件與版本以 `package.json`、`package-lock.json` 為準。Web 經 Vite／反向代理連至 API；正式白板採明確 Origin，不使用 wildcard 與 credentials 的不安全組合。正式環境使用 HTTPS 及正確 Cookie 設定；本機可使用 `127.0.0.1` 與 `localhost` 的明確來源。外部部署須另確認代理、WebSocket、網路限制與權限設定。

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File scripts/start-local.ps1
```

僅在隔離測試環境需要匿名共用開發時才使用 `-AnonymousDev`。切換埠或模式前關閉原服務。不得把真實 `.env`、資料庫密碼、OAuth／SMTP 私密資料或 Token 放入 Git。

### 12.1 SQL 安裝與升級

白板 Schema 以 MySQL 8.4 LTS 為目標。`mysql/board_schema_install.sql` 為人工安裝入口，依序整合三份必要 Migration；原始 Migration 仍為 Schema 定義的來源，供 Docker 初始化及自動化測試使用。一般安裝不包含匿名共用開發模式、測試資料、清除資料或會員帳號管理。

| 使用情境 | 執行方式 |
| --- | --- |
| 新環境 | 先依既有專案流程執行 `mysql/建立資料庫.sql`、`mysql/建立註冊帳號資料表.sql`，再執行 `mysql/board_schema_install.sql` |
| 既有本機環境 | 備份並確認 `overdrive`、`workflows`、`user_accounts` 已存在，以具備必要 DDL／DML 權限的帳號執行整合安裝檔 |
| Docker 新資料卷 | 由 `infra/compose.yaml` 依原始 Migration 順序初始化，不另外執行整合安裝檔 |
| Docker 既有資料卷 | 先備份及檢查 Schema，再人工執行缺少的 Migration；不可刪除資料卷作為升級方式 |

MySQL Workbench 中開啟 `mysql/board_schema_install.sql`，確認連線及目標資料庫後，執行整份腳本並於錯誤時停止。整合檔固定使用 `overdrive`，不得在未確認的伺服器上執行。MySQL DDL 具有隱含提交行為；安裝並非單一可回滾的交易。既有 Migration 以條件檢查及 `CREATE TABLE IF NOT EXISTS` 支援重複執行，但不會自動修復不相容的既有 Schema。舊 Workflow 與同 ID Board 的關聯可能被補齊，既有 Graph 及主鍵不會被重寫。

安裝後可執行下列唯讀查詢，確認七張白板相關資料表存在；仍須依資料模型核對索引、外鍵及欄位，不能僅以資料表數量判定升級完成。

```sql
SELECT TABLE_NAME
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'overdrive'
  AND TABLE_NAME IN (
    'boards', 'board_modules', 'board_yjs_snapshots', 'board_yjs_updates',
    'anonymous_sessions', 'board_guest_invites', 'board_guest_grants'
  )
ORDER BY TABLE_NAME;
```

### 12.2 Migration 與選用 SQL

| 類別 | 檔案（`mysql/`） | 用途 |
| --- | --- | --- |
| 必要 1 | `20261207_v41_board_persistence.sql` | Board、Module、Workflow 關聯與 Yjs 持久化 |
| 必要 2 | `20261208_v411_s2_anonymous_sessions.sql` | 匿名 Session |
| 必要 3 | `20261208_v411_s41_guest_access.sql` | 訪客邀請與授權 |
| 選用 | `20261208_v41_anonymous_dev.sql` | 僅隔離匿名共用開發環境使用，允許 Board 擁有者為 NULL；一般訪客協作不需要 |
| 測試 | `20261207_v41_seed_data.sql` | 建立指定測試白板，僅限本機測試環境 |
| 測試清除 | `20261207_v41_seed_cleanup.sql` | 永久刪除符合固定 ID 及標記的測試白板與相依資料，禁止用於一般安裝 |

必要 Migration 異動時，以以下指令重新產生整合安裝檔並檢查一致性。指令只產生或檢查 SQL 文字，不連線資料庫。

```powershell
node scripts/build-board-schema-sql.mjs
node scripts/build-board-schema-sql.mjs --check
```

基礎資料庫、會員及 API 帳號 SQL 沿用既有初始化流程，不納入白板整合安裝檔。

## 13. 驗收規格

### 13.1 自動化測試

```powershell
npm run check
npm run test --workspace api
node --experimental-strip-types --test apps/web/test/*.test.mjs
node --test packages/shared/test/*.test.js
npm run build
```

API 測試已包含 Worker Engine；`npm run test:engine` 可單獨執行，統計時不重複計入。實際 MySQL 測試須使用獨立測試庫並依測試檔前置條件啟用。瀏覽器測試位於 `apps/web/test/browser/`，需另備瀏覽器測試環境。

### 13.2 功能驗收條件

| ID | 驗收情境 | 通過條件 |
| --- | --- | --- |
| B01 | Demo／Local 建立、儲存與重開 | Graph 保留；Demo 重置與另存不覆蓋其他文件 |
| B02 | Server 管理與存取 | 清單、建立、重新命名、軟刪除以伺服器回應為準；未授權拒絕 |
| B03 | 儲存及異常恢復 | Ctrl+S／自動儲存須取得交易確認；錯誤不顯示成功 |
| B04 | JSON 移轉 | 新 ID、群組及連線參照正確；固定文字保持原樣；錯誤匯入不覆蓋原文件 |
| W01 | 九節點獨立測試 | 設定、合法輸入、空資料及錯誤格式結果符合節點契約 |
| W02 | 九節點串接 | Filter Main、IF 雙分支、Set、Sort、Limit、Split Out 與 Output 結果正確 |
| W03 | 三種執行入口 | Workflow、To Here、Step 執行範圍正確；正式 Revision 衝突拒絕執行 |
| W04 | Expression 及 Item Linking | 正確解析來源 Run／Port；缺失或歧義報錯；Fixed 不被解析 |
| W05 | Pin Data 與 Stale | 釘選與快取遵守來源及版本；修改設定使相關結果失效 |
| W06 | Data Viewer | Schema／Table／JSON 對應同一選取結果；零筆、缺值、Stale 明確呈現 |
| W07 | 參數映射 | Key／Value／Index 規則一致，無 Alt 依賴；替換、清除與 Undo 正常 |
| C01 | 多人同步 | 有效會員及訪客在同 Room 同步，不同 Room 隔離；游標身分正確 |
| C02 | 權限失效 | 訪客撤銷、登出、白板刪除後阻止後續操作及錯誤 ACK |
| C03 | 斷線與資料庫異常 | 重連及重送一致；失敗不產生假成功；既有資料不遭覆蓋 |
| C04 | Undo／Redo 與 Run 隔離 | 自己的操作歷史獨立；不能讀取或取消其他 principal 的 Run |
| D01 | 安裝與部署 | npm ci、型別檢查、Production Build、真實 MySQL 及必要服務均正常 |
| D02 | 安全性 | Origin、ACL、敏感設定與 SSRF 防護、容量限制及部署安全驗收通過 |

### 13.3 現行驗收狀態

| 項目 | 狀態 |
| --- | --- |
| Web 自動化測試 | 119/119 通過 |
| API＋Worker Engine | 209/211 通過，2 項真實 MySQL 跳過 |
| Shared | 5/5 通過 |
| 合計 | 333 通過、0 失敗、2 跳過（不重複加總） |
| TypeScript | 型別檢查通過 |
| Production Build | 未通過環境驗證；缺少 Linux 原生建置依賴，未完成 Windows 建置 |
| 真實瀏覽器、MySQL、跨電腦及外部部署 | 待實機驗收 |

以上為 SQL 整合版本（原始歷史 `6db3de6`）的既有測試紀錄，不代表本文件建立時重新執行測試或完成安全稽核。正式 Release 前應完成實際 Windows 安裝、瀏覽器互動、MySQL 交易、協作與外部部署測試。正式團隊／專案 ACL、跨分頁本機寫入互斥、分散式 Room、永久 Run History 與完整依賴安全檢查目前不在已完成範圍內。
