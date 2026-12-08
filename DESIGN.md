# OVERDRIVE Design System

更新日期：2026-12-08。介面語言：繁體中文。

本文件供設計協作及匯入 Stitch 等設計工具時參考，描述 OVERDRIVE 的視覺、版型、元件與互動規則。可搭配「OVERDRIVE 網站設計.fig」使用。文件中的來源路徑供追溯；單獨上傳本檔不會同時上傳程式碼或圖示。

## 1. 專案定位與設計方向

OVERDRIVE 是結合白板協作、圖文整理與工作流程編輯的網頁工具，包含工作區、白板、團隊、專案、成員及帳號管理。白板支援文字、便利貼、形狀、連線及範本；流程編輯器以節點及連線呈現資料處理流程。

採明亮、簡潔的工具型介面：白色表面、深灰文字、低彩度灰階與柔黃色互動提示。以留白、細邊框、背景色及清楚對齊建立層級。一般面板與流程節點卡片不使用陰影；便利貼依懸停與按住狀態呈現陰影。局部浮動選單、彈窗及既有編輯控制的陰影依現有樣式保留，不能擴大套用到所有元件。

正式畫面以 OVERDRIVE 為產品名稱；早期切版文件中的 SyncBoard 為舊名稱。不要把設計稿旁註、Figma 元件名稱或展示文字直接作為產品文案。

## 2. 規格來源與適用方式

| 來源 | 用途 |
| --- | --- |
| `docs/page-typesetting.md` | 頁面配置、共用版型、功能入口及互動需求 |
| `docs/OVERDRIVE-style-spec.md` | 色彩、文字、尺寸、元件狀態與已確認覆寫 |
| `docs/OVERDRIVE-codex-spec.md` | 同一設計規格的結構化數值及驗收條件 |
| `apps/web/src/` | 現有 React、TypeScript 與 CSS 實作 |
| `apps/web/public/images/` | 現有 SVG 圖示素材 |
| Figma：OVERDRIVE 網站設計 | 原始元件與畫面參考，檔案識別碼 `asSuQYRvW3FzgghTY7LuQS` |

本檔依本地規格及程式整理，未重新連線核對 Figma 最新內容。Figma 原始數值如與規格內已確認的更新不同，使用已確認更新。規格與現有實作不同時分別標示，不把程式中出現的所有樣式自動視為核定設計。

保留既有框架、元件及 CSS 變數。早期切版文件提及 Tailwind CSS；目前前端使用 React、TypeScript、Vite 及既有 CSS，不因此要求引入或更換樣式框架。

## 3. 色彩系統

### 3.1 核心色票與既有 CSS 變數

| 色碼 | CSS 變數 | 用途 |
| --- | --- | --- |
| `#FFFFFF` | `--surface` | 頁面、面板、卡片及輸入框白底 |
| `#444445` | `--text-primary` | 主要文字、圖示及形狀預設邊框 |
| `#F5F5F5` | `--surface-subtle` | 淺灰表面、導覽 Hover、卡片及輸入框預設邊框 |
| `#E8E8E9` | `--surface-active` | 灰色互動背景、分隔線、停用輸入框背景 |
| `#DBDBE0` | `--input-border-hover` | 通用輸入框 Hover 邊框 |
| `#E05454` | `--input-border-error` | 表單錯誤邊框及失敗狀態 |
| `#BCBCC9` | `--text-placeholder` | 輸入提示、輔助標籤及資料型別 |
| `#DFE3E8` | `--search-border` | 面板搜尋欄邊框 |
| `#EDE186` | `--accent` | 主要按鈕、工具選取、欄位 Focus |
| `#DFD16A` | `--accent-hover` | 主要按鈕 Hover、圖示按鈕 Active |
| `#E6D33F` | `--primary-pressed` | 主要按鈕按下狀態 |
| `#F8EEA8` | `--secondary-hover-bg` | 次要按鈕 Hover、文字物件連接中的接點 |
| `#F5E677` | `--secondary-pressed-bg` | 次要按鈕按下背景 |
| `#CAB935` | `--secondary-interaction-text` | 次要按鈕 Hover／Active 文字 |
| `#F5DF73` | `--icon-focus-bg` | 圖示按鈕 Focus |
| `#FFF2A8` | `--note-bg` | 一般便利貼預設背景 |
| `#625629` | `--note-text` | 一般便利貼預設文字 |
| `#325FE6` | `--version-text` | 版本標籤；亦用於文字物件選取框及現有全域鍵盤焦點 |

以上變數來自 `apps/web/src/styles/global.css`；保留不同黃色的用途，不合併成同一色。

### 3.2 執行狀態

| 狀態 | 色碼 | 節點設定頂欄顯示 |
| --- | --- | --- |
| 尚未執行／設定已變更 | `#777777` | 尚未執行／待重新測試 |
| 執行中 | `#81AFDF` | loading |
| 成功 | `#33B9B2` | success |
| 失敗 | `#E05454` | error |

狀態文字為 Noto Sans TC Regular 400、12px、14px 行高、字距 0，至少寬 57px，置中且無底色、邊框及內距。「待重新測試」寬度依文字增加。顏色應搭配文字說明；顯示文案不改動底層執行狀態值。

### 3.3 白板預設色票

色票各 32 × 32px，每排五個，共兩排；不任意改變順序。

| 位置 | 第 1 個 | 第 2 個 | 第 3 個 | 第 4 個 | 第 5 個 |
| --- | --- | --- | --- | --- | --- |
| 上排 | `#FFFFFF` | `#E6E6E6` | `#FFAFA3` | `#FFD3A8` | `#FFE299` |
| 下排 | `#B3EFBD` | `#B3F4EF` | `#A8DAFF` | `#D3BDFF` | `#FFA8DB` |

顏色編輯器的初始近期色為 `#FFFFFF`、`#444445`、`#F5DF73`、`#F3A8AC`、`#AADBC8`、`#B2C8F6`，與預設色票分開；近期色會依使用者操作改變。HSV／HSL 選色、吸管及自訂十六進位輸入產生的顏色不限於上述色票。

### 3.4 範本色彩

目前範本目錄使用 `#D8EEFF`（藍）、`#D9F7F4`（青）、`#DEF5E3`（綠）、`#FFF2C5`（黃）、`#FBE0ED`（粉）及 `#E8E8E9`（灰）。範本連線為 `#B1B1B7`，邊框為 `#85858D`；此組為現有實作色，不取代白板預設色票或品牌主色。

### 3.5 透明度、陰影與展示色

透明度是獨立屬性，保留物件色彩與透明度設定。便利貼 Hover 陰影為 `0 3px 8px 0 rgba(81,71,34,0.149)`，Hold 陰影為 `0 8px 16px 0 rgba(81,71,34,0.302)`。其他程式中出現的透明色、漸層與遮罩列於附錄。

`#F0F0F0`、`#F6F6F6` 在原設計規格中是展示區背景；`#9747FF` 紫色虛線為 Figma 元件集標記。不能僅因它們出現在 Figma 就當作正式全域樣式；相同色碼若在程式其他位置使用，依該位置用途判讀。

## 4. 字體與文字層級

中文使用 Noto Sans TC，英文與數字使用 Inter；中文備援為 Microsoft JhengHei 及 sans-serif。程式碼、JSON 使用現有等寬字體。不要以影像取代一般介面文字。

| 用途 | 字體／字重 | 字級 | 行高 | 字距 |
| --- | --- | --- | --- | --- |
| 頂部頁面與白板標題 | Noto Sans TC 700 | 16px | 140% | 0 |
| 側欄導覽 | Noto Sans TC 400 | 16px | 140% | 0.12em |
| 右側面板標題 | Noto Sans TC 400 | 16px | 27px | 0.12em |
| 編輯區小標題 | Noto Sans TC 500 | 14px | 自然行高 | 0.12em |
| 節點卡片標題 | Noto Sans TC 或 Inter 400 | 18px | 24px | 0 |
| 節點卡片說明 | Noto Sans TC 100 或 Inter 200 | **12px** | **19.5px** | 0 |
| 表單文字 | Noto Sans TC 400 | 12px | 自然行高 | 0 |
| 面板輔助說明 | Noto Sans TC 400 | 12px | 18px | 0 |
| 節點分類 | Inter 400 | 12px | 15px | 0 |
| 主要按鈕 | Inter 400 | 18px | 自然行高 | 0.12em |
| 邀請協作按鈕 | Inter 500 | 18px | 自然行高 | 0.12em |
| 一般便利貼 | Noto Sans TC 400 | 14px | 自然行高 | 0 |
| 版本標籤 | Noto Sans TC 700 | 13px | 140% | 0 |
| Logo 文字參考 | Inter 800 | 17px | 自然行高 | 0 |
| 範本內文 | Noto Sans TC 400 | 22px 基準 | 1.5 | 0 |

節點卡片說明 12px 是已確認覆寫，取代原稿 13px；不可連帶改成 18px 行高、400 字重或改變卡片高度。Figma Auto 行高表示自然行高，不自行換算成固定值。官網大型標題沿用其頁面配置，不把編輯器 16px 標題當作所有頁面的最大字級。

## 5. 尺寸、圓角與間距

| 項目 | 規格 |
| --- | --- |
| 一般按鈕／輸入框／流程節點卡片圓角 | 8px |
| 一般便利貼圓角 | 6px |
| 面板搜尋欄圓角 | 4px |
| 導覽項目 | 四側內距 12px，圖文間距 8px |
| 節點卡片 | 上下內距 14px、左右 16px，內容間距 16px |
| 輸入框 | 左右內距 9px，內容間距 7px |
| 一般便利貼 | 上及左右 15px、下 20px |
| 右側面板 | 區塊間距 18px |

保留 7、9、14、18px 等來源數值，不全面改成 4／8px 倍數。來源固定寬高是參考尺寸，不能直接推定為所有視窗的固定頁面尺寸。

## 6. 共用版型

公開官網使用 Public Navbar，左側 Logo、中間產品特色／模板介紹／常見問題、右側登入及註冊，下方有深色分隔線。

登入後採 Sidebar、Topbar、Main Content。Sidebar 展開寬 200px，收合寬 76px；白底，上 25px、左右 14px、下 18px 內距，項目間距 12px。導覽依序包含 Logo、總覽、白板清單、建立白板、團隊管理、設定及底部帳號入口，當前頁面保留選取回饋。

Topbar 高 60px，參考左右內距 31px。工作區頁面依版型呈現搜尋及使用者入口；白板頁面呈現白板標題、協作者頭像及邀請協作。右側工具／樣式面板寬 320px、主要內容寬 280px，上下內距參考 23px，分隔線為 1px `#E8E8E9`。工具面板與樣式面板的來源稿高不是固定視窗高度要求。

編輯器左側導覽可收合，中央畫布使用剩餘空間；右側依選取內容顯示工具或樣式面板。預設畫布不強制展開右欄，顏色面板返回時保留開啟來源的文字、便利貼或形狀設定。

## 7. 基礎元件與狀態

### 7.1 按鈕

| 類型 | 參考尺寸 | 外觀 |
| --- | --- | --- |
| 主要按鈕 | 116 × 37px | 8px 圓角、無邊框、深灰文字；預設 `#EDE186`、Hover `#DFD16A`、Active `#E6D33F` |
| 邀請協作 | 118 × 37px | 8px 圓角、3px `#EDE186` 邊框；預設白底黃字；Hover `#F8EEA8`、Active `#F5E677`，互動文字 `#CAB935` |
| 導覽按鈕 | 206 × 44px 來源尺寸 | 8px 圓角；預設透明、Hover `#F5F5F5`、Active `#E8E8E9`，深灰文字 |
| 工具列按鈕 | 可見底板 44 × 40px | 8px 圓角、24px 圖示；預設透明、Hover `#E8E8E9`、Active `#EDE186` 配白圖示 |
| 圖示按鈕 | 36 × 36px | 8px 圓角；預設透明、Hover `#E8E8E9`、Active `#DFD16A`、Focus `#F5DF73` |

導覽來源寬 206px 與 Sidebar 寬 200px 的差異尚待確認，現有排版內按可用寬度容納，不能硬塞造成溢出。主要及次要按鈕 Focus／Disabled／Loading 的完整設計尚待補齊，沿用既有回饋並標明實作狀態。

### 7.2 輸入框

一般及密碼欄來源尺寸 332 × 43px，1px 邊框、8px 圓角、左右內距 9px、12px 文字；密碼欄包含可辨識的顯示／隱藏控制。

| 狀態 | 背景 | 邊框 | 文字 |
| --- | --- | --- | --- |
| Default／Filled | `#FFFFFF` | `#F5F5F5` | 提示 `#BCBCC9`；已填 `#444445` |
| Hover | `#FFFFFF` | `#DBDBE0` | 提示 `#BCBCC9` |
| Error | `#FFFFFF` | `#E05454` | 保留已填內容，錯誤訊息置於欄位附近 |
| Focus | `#FFFFFF` | `#EDE186` | `#444445` |
| Read-only | `#FFFFFF` | `#444445` | `#444445` |
| Disabled | `#E8E8E9` | 無可見邊框 | `#F5F5F5` |

節點設定及資料檢視器控制項另有 2026-12-07 覆寫：Hover 改為 `#EDE186` 邊框及 `#444445` 文字，包含提示文字及空選項；Error／Read-only／Disabled 不套用 Hover。Focus 為單層黃邊，不加陰影。Expression 與 Fixed 同用白底及欄位狀態，模式與預覽獨立呈現。條件區單行控制項最小高 43px；搜尋、分頁及來源列保留緊湊高度，JSON 保留等寬字體與既有高度。

### 7.3 核取方塊

可見框 20 × 20px、4px 圓角、1px 邊框。未勾選白底灰邊；Hover 灰底灰邊（`#E8E8E9`）；已勾選黃底黃邊（`#EDE186`），深灰勾號。勾號使用既有 SVG，僅在實際 checked 時顯示。鍵盤焦點另加 2px 黃框、2px 外距，Focus 不改變勾選值。保留原生 input 與標籤操作。

資料檢視器欄位設定沿用縮小版本：13 × 13px、2.6px 圓角、15.6px 勾號圖示框，上／右／下／左外距為 3／3／3／4px，標籤間距 3px。Disabled、半選取及已勾選 Hover 尚待補齊。

### 7.4 下拉選單、彈窗與更多選單

下拉可開啟、選擇、關閉，支援點擊外部關閉；選取結果需更新。彈窗置中，包含標題、右上關閉、欄位及右下操作，背景使用既有遮罩／霧化，小螢幕允許內部捲動。刪除操作先呈現確認，團隊刪除需提醒所屬專案也會刪除；取消不修改資料。

## 8. 工作區頁面

| 頁面／流程 | 版面與互動重點 |
| --- | --- |
| 官網首頁 | 公開導覽、主視覺背景圖、「立即開始」「了解更多」；導覽及 CTA 導向對應流程 |
| 特色介紹 | 左圖右文與左文右圖交錯；以含區段標題的虛線分隔；正式圖文未提供者保留待補註記 |
| 登入／錯誤狀態 | 置中表單、淡化背景；帳號、密碼、記住我、忘記密碼、登入及註冊入口；錯誤置於表單附近並保留帳號 |
| 註冊 | 延續登入版型；帳號、密碼、暱稱、確認註冊與登入入口；第三方登入依實際支援呈現 |
| 工作區總覽 | 歡迎文字、建立白板、工作區／白板／團隊三張統計卡、最近白板與查看全部 |
| 白板清單 | 建立入口卡、最近白板、擁有者篩選、排序、卡片／列表切換；白板卡片可進入編輯 |
| 建立白板 | 大型置中彈窗，長度／寬度／像素欄位及 n8n、白板、心智圖、流程圖、便利貼、範本六種模式 |
| 團隊／專案管理 | 團隊切換、建立團隊／專案、排序、擁有者篩選、卡片／列表及每筆更多選單 |
| 團隊／專案建立與編輯 | 團隊名稱、成員；專案所屬團隊、名稱及非必填簡述；明確區分儲存與取消 |
| 成員管理 | 團隊與所屬專案選單、名稱／Email／權限欄位及新增成員；新增彈窗呈現待加入清單，預設檢視者 |
| 個人資料 | 左側圓形頭像與編輯入口；右側姓名、Email、密碼變更及確認，儲存置右下 |

團隊管理列表每個專案各占一列，重複顯示團隊名稱；卡片模式每個專案一張卡，空團隊保留。搜尋跨工作區；排序含日期新到舊（預設）、舊到新、名稱 A–Z、Z–A，切換檢視時保留搜尋／排序／篩選。

統計與列表依資料呈現；空白、載入、失敗狀態需清楚回饋。第三方登入、通知及未完成 API 不能僅憑視覺呈現宣稱已完成。早期登入稿的灰藍區塊屬示意，正式共用色票以本檔第 3 節及已確認規格為準。

## 9. 白板與流程編輯器

### 9.1 工具側欄卡片與畫布節點

側欄可用工具卡片以白底、8px 圓角、1px `#F5F5F5` 邊框、無陰影呈現。來源主元件 278 × 109px，側欄實例寬 280px；單行說明約高 90px，兩行約高 109px。首列為圖示、標題、右側新增按鈕，次列為說明。Hover 僅將邊框改為 `#EDE186`，離開還原；停用卡片不套用 Hover，不把第一張永久設為黃框。超過兩行說明的統一策略待確認。

畫布流程節點包含手動觸發、HTTP、排序、限制、條件判斷、篩選、設定資料、輸出，以及現有 Split Out。Figma 原始八種節點列為原稿範圍；Split Out 為現有實作擴充，不冒稱原稿已有。節點區分可用、作用中、錯誤、成功狀態，連接點區分預設、Hover、Active；IF 分開呈現 True／False 輸出。

### 9.2 便利貼、形狀與純文字

一般便利貼參考 160 × 160px、6px 圓角、`#FFF2A8` 背景、`#625629` 文字；預設無陰影，Hover／Hold 使用折角與指定陰影。

一般形狀沿用 20 種 SVG 輪廓，預設寬與最小高度 160px、白底、1px `#444445` 邊框；文字為 Noto Sans TC 400、14px、自然行高、深灰色。文字在輪廓內的安全區換行；逐形狀內距以來源規格及 `shapeOptions.ts` 實作為準，不能把所有形狀當成同一矩形文字區。保留水平對齊設定，內容增減時高度同步調整，手動高度為下限。十字形、左右箭頭、星形保持寬高比；輪廓縮放維持線寬，形狀不使用便利貼折角或陰影。

純文字預設及最小尺寸 160 × 40px、透明底、6px 圓角、左右內距 15px，上下為 0；Noto Sans TC 400、14px、1.5 行高、深灰色。預設水平及垂直置中；選取外框 2px `#325FE6`。調整物件大小時保留字級，依寬度換行；編輯時隱藏縮放控制點。

文字與形狀接點位於上下左右中央，感應區 32 × 32px、可見圓點 12 × 12px，灰底加 1px 白框。文字接點 Hover 為 `#BCBCC9`、連接中為 `#F8EEA8`；依物件類型保留各自顯示規則，無 Hover 裝置維持可見。連線與接點跟隨物件邊界。

### 9.3 樣式、連線與資料檢視器

樣式欄包含便利貼、文字、形狀、箭頭及顏色五類，依選取物件切換。透明度列為標籤、164px 滑桿與 64px 百分比欄位。四種水平對齊按鈕各 40 × 34px。連線含三種路徑，起點／終點箭頭各六種，保留現有選取回饋與連接關係。

節點設定呈現參數及 INPUT／OUTPUT 資料，保留來源、Run、端口、搜尋、分頁及欄寬控制。資料檢視器「重設欄寬」「顯示全部欄位」使用白底、1px `#E8E8E9` 邊框、5px 圓角、上下 4px／左右 7px 內距，11px／13px 深灰文字，高度至少 23px、無陰影。Schema 欄位標籤為白底、灰邊、6px 圓角；名稱深灰、型別灰紫，以 1 × 11px 灰線分隔，元素間距 6px；寬度隨文字，不固定範例寬度。

## 10. 範本與 Markdown

六種範本依 `apps/web/src/features/workflow/templates/catalog.ts` 保留節點位置、尺寸、分組及連線。範本內文統一 22px 基準、Noto Sans TC 400、1.5 行高、`#444445`，顯示及編輯均水平垂直置中。一般形狀左右內距 15px、上下 5.5px；便利貼四邊 5.5px、菱形左右 32px、流程圖正圓左右 21.75px、時間軸圓點左右 5.4px，隨範本比例縮放。範本尺寸固定，長內容在安全區內換行及捲動。

流程圖開始／結束為 100 × 100px 正圓，來源位置 (47, 250)、(1078, 250)。旅程圖為 1600 × 1890px，20 張便利貼各 290 × 290px；階段標題寬 290px，列標籤 210 × 112px 並垂直置中。便利貼首列 Y=138，列間距 75.5px，預覽及新增列同步比例。

文字、形狀與便利貼支援六級標題、粗斜體、刪除線、清單、待辦、超連結、引用、行內／區塊程式碼、分隔線及表格。雙擊編輯原始 Markdown，完成後顯示排版；一般物件 Ctrl／Command + Enter 完成，範本 Enter 完成、Shift + Enter 換行。保留原始內容、協作及復原／重做。表格灰色細邊框，儲存格換行，程式碼區塊允許水平捲動；忽略 HTML，不顯示 Markdown 圖片。面板指定的物件連結以獨立「開啟連結」入口呈現。

## 11. 圖示與素材

優先使用 `apps/web/public/images/navigation/` 與 `apps/web/public/images/editor/` 的既有 SVG。一般圖示參考 24 × 24px、導覽圖示 20 × 20px，採圓弧線條風格；連線選項參考 23 × 19px。保留資產原始比例，不強行拉伸尺寸較小或含小數尺寸的圖示。

純圖示控制應具可辨識名稱，保留焦點提示。SVG 固定 fill／stroke 及 currentColor 用法按實際素材處理，不因全域換色破壞多色或狀態圖示。Logo、照片、字型檔需另外附上才能讓外部工具取得；本文件不內嵌這些素材。

## 12. 響應式與可用性

桌面以可收合左欄、伸縮中央區與右側面板構成。保留現有媒體查詢與長內容捲動；例如現有 annotation drawer 在 740px 以下採浮動位置，這是目前局部實作，不代表全站已核定同一斷點。Figma 稿面固定高寬不能直接用作手機限制。

表單有標籤與欄位附近錯誤訊息，唯讀與停用語意分開；狀態不只靠顏色。下拉、核取方塊及按鈕保留鍵盤操作與焦點。現有全域 focus-visible 使用 2px `#325FE6` 外框與 2px 外距；編輯器及 Checkbox 可依規格有局部黃色覆寫，不能把所有 Focus 誤當同一背景色。

長文字換行、截斷、增高或捲動依物件類型處理；一般物件可隨內容增高，固定範本在區內捲動。沿用現有減少動態效果支援。現有局部動畫不代表全站已有統一動畫時長。

## 13. 設計驗收

- 品牌名稱、繁體中文文案、共用導覽及當前頁面選取狀態一致。
- 色彩依用途使用，元件狀態符合對應表，錯誤狀態不被 Hover／Focus 蓋過。
- 節點卡片說明維持 12px／19.5px／原字重；無多餘陰影或固定首張黃框。
- 字型、字距、圓角、內距、圖示比例與面板寬度符合來源。
- Checkbox 勾號只跟隨 checked，鍵盤 Focus 不改變值。
- 表單、彈窗、下拉、排序與篩選有實際回饋；取消操作不修改資料。
- 白板文字保持設定字級，連線跟隨物件，範本長內容不破壞固定尺寸。
- 右側面板、長列表及小螢幕彈窗可存取完整內容。
- 不把展示色、Figma 紫框、旁註或尚未核定建議當成完成設計。

## 14. 待確認與已知差異

尚待核定：部分狀態 display 的語意；主要／次要按鈕完整 Focus、Disabled、Loading；Checkbox Disabled／半選取／已勾選 Hover；導覽 206px 與 Sidebar 200px 的來源差異；工具列 42／44px 外框差異；完整手機平板斷點及右欄行為；統一動畫規則；部分長文與無資料畫面；淺色文字對比與節點說明字重。

早期頁面規格中未定案的導向、OAuth、通知、成員邀請及資料規則，需按現有已完成功能與後續確認處理。本文件不替未提供設計的功能新增完整流程。色彩附錄是掃描當下的實作清單，包含局部舊樣式及素材色，並非全部都是品牌色或應推廣到其他畫面的設計 token。

## 15. 前端色彩完整盤點

本清單於 2026-12-08 掃描 204 個第一方前端檔案，範圍為 `apps/web/src/`（排除 dev、test、tests 目錄）與 `apps/web/public/` 中的 CSS、TS／TSX、JS／JSX、SVG、HTML。未掃描 node_modules、編譯輸出、後端、外部套件樣式、圖片像素、未上傳字型或 Figma 檔內容。列出的色值代表原始碼出現，不保證每項在目前路由可見；使用者資料及自訂色彩沒有有限完整色票。

短 HEX 轉為完整 HEX 並合併大小寫；RGB／RGBA／HSL 保留原表示法與透明度，不與 HEX 跨格式合併。來源列出全部命中檔案與行號，宣告線索供辨識用途。排除 SVG 名稱中的 HTML 數字字元實體（例如 `&#230;`），避免將字元編碼誤當色碼。`none` 表示無填色／無描邊，`inherit`、`var(...)` 依引用解析，均不算新顏色。

本次盤點共 282 種色值表示：263 種 HEX、9 種固定函式色值，以及 10 種命名／透明／繼承色。不同表示法可能顯示相同顏色。

### 15.1 HEX 色值

| 色值 | 原寫法 | 宣告／用途線索 | 全部來源檔案與行號 |
| --- | --- | --- | --- |
| `#087C4A` | `#087c4a` | `-json-string { color:#7b2cbf; }.dv-json-number { color:#087c4a; }.dv-json-literal { color:#ad4b10; }` | `apps/web/src/features/workflow/components/data-viewer/dataViewer.css:58` |
| `#088A47` | `#088a47` | `color: #088a47;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:553` |
| `#0F172A44` | `#0f172a44` | `box-shadow: 0 6px 32px #0f172a44;` | `apps/web/src/styles/global.css:408` |
| `#15803D` | `#15803d` | `background: #15803d;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:482` |
| `#16A34A` | `#16a34a` | `ntSize: 11 }, style: { ...edge.style, stroke: count ? "#16a34a" : "#9ca3af" } };`<br>`&lt;b&gt;OUTPUT&lt;/b&gt;{result && &lt;CheckCircle2 size={17} color="#16a34a" /&gt;}&lt;/div&gt;&lt;div className="tabs"&gt;{(["Schema", "Table", "JSON"] as` | `apps/web/src/features/workflow/components/WorkflowEditor.tsx:1925`<br>`apps/web/src/features/workflow/nodes/httpRequest/HttpRequestResultPanel.tsx:28` |
| `#176A40` | `#176a40` | `color: #176a40;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:736` |
| `#17934E` | `#17934e` | `color: #17934e;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:89` |
| `#19203480` | `#19203480` | `background: #19203480;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:743` |
| `#1A233755` | `#1a233755` | `box-shadow: 0 14px 60px #1a233755;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:752` |
| `#1F9B64` | `#1f9b64` | `color: #1f9b64;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:277` |
| `#20223514` | `#20223514` | `box-shadow: 0 4px 16px #20223514;`<br>`d #e8e8e9; border-radius: 10px; box-shadow: 0 4px 16px #20223514; }` | `apps/web/src/components/layout/boardTopbar.css:20`<br>`apps/web/src/features/workflow/components/editorChrome.css:545,555` |
| `#21314C` | `#21314c` | `color: #21314c;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:239` |
| `#2458BC` | `#2458bc` | `color: #2458bc;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:540` |
| `#252833` | `#252833` | `color: #252833;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:186` |
| `#255DCC` | `#255dcc` | `color: #255dcc;`<br>`border-bottom-color: #255dcc;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:164,165` |
| `#262B35` | `#262b35` | `color: #262b35;`<br>`color: #262b35;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:3,910` |
| `#273052` | `#273052` | `color: #273052;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:263` |
| `#285ED6` | `#285ed6` | `background: #285ed6;`<br>`border: 1px solid #285ed6;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:68,69` |
| `#286B43` | `#286b43` | `.priority-badge.priority-low { color: #286b43; border-color: #bed9c7; background: #e9f4ed; }` | `apps/web/src/styles/workspacePages.css:59` |
| `#2F3750` | `#2f3750` | `color: #2f3750;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:923` |
| `#30323B` | `#30323B`、`#30323b` | `stroke-linecap="round" stroke-linejoin="round" stroke="#30323B"/&gt;`<br>`stroke-linecap="round" stroke-linejoin="round" stroke="#30323B"/&gt;` | `apps/web/public/images/editor/comment.svg:3`<br>`apps/web/public/images/editor/import.svg:3`<br>`apps/web/public/images/editor/pan.svg:3`<br>`apps/web/public/images/editor/shape.svg:3,4,5,6`<br>`apps/web/public/images/editor/sticky.svg:3,4`<br>`apps/web/public/images/editor/template.svg:3`<br>`apps/web/public/images/editor/text.svg:3`<br>`apps/web/src/features/workflow/components/editorChrome.css:519` |
| `#32343C` | `#32343c` | `border-top: 5px solid #32343c;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:46` |
| `#323E84` | `#323e84` | `background: #323e84;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:833` |
| `#325FE6` | `#325fe6` | `--version-text: #325fe6;` | `apps/web/src/styles/global.css:19` |
| `#333333` | `#333` | `.dv-viewer mark { background:#ede186; color:#333; }` | `apps/web/src/features/workflow/components/data-viewer/dataViewer.css:59` |
| `#33B9B2` | `#33b9b2` | `.ns-status[data-state=success] { color: #33b9b2; }`<br>`.workflow-node[data-kind=output] { --node-ink: #33b9b2; }` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:506`<br>`apps/web/src/styles/global.css:278` |
| `#3468BA` | `#3468ba` | `color: #3468ba;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:315` |
| `#356AC0` | `#356ac0` | `color: #356ac0;`<br>`color: #356ac0;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:144,372` |
| `#368F63` | `#368f63` | `.workflow-node { --node-ink: #368f63; color: var(--node-ink); height: 112px; }` | `apps/web/src/styles/global.css:274` |
| `#385BE8` | `#385be8` | `background: #385be8;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:74` |
| `#3C4C65` | `#3c4c65` | `color: #3c4c65;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:222` |
| `#3D526C` | `#3d526c` | `color: #3d526c;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:382` |
| `#3E4E65` | `#3e4e65` | `color: #3e4e65;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:333` |
| `#4156E5` | `#4156e5` | `border-bottom: 2px solid #4156e5;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:194` |
| `#424954` | `#424954` | `color: #424954;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:522` |
| `#425DCC` | `#425dcc` | `color: #425dcc;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:320` |
| `#4360BB` | `#4360bb` | `color: #4360bb;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:683` |
| `#444444` | `#444` | `nsparent; border: 2px solid white; box-shadow: 0 0 2px #444; }`<br>`x solid white; border-radius: 50%; box-shadow: 0 0 2px #444; pointer-events: none; }` | `apps/web/src/features/workflow/components/colorEditor.css:7,9` |
| `#444445` | `#444445` | `.5" stroke-width="1.35" stroke-linecap="round" stroke="#444445"/&gt;`<br>`stroke-linecap="round" stroke-linejoin="round" stroke="#444445"/&gt;` | `apps/web/public/images/editor/add.svg:3`<br>`apps/web/public/images/editor/arrow-end-0.svg:2`<br>`apps/web/public/images/editor/arrow-end-1.svg:2`<br>`apps/web/public/images/editor/arrow-end-2.svg:2`<br>`apps/web/public/images/editor/arrow-end-3.svg:2`<br>`apps/web/public/images/editor/arrow-end-4.svg:2`<br>`apps/web/public/images/editor/arrow-end-5.svg:2`<br>`apps/web/public/images/editor/arrow-line-0.svg:3`<br>`apps/web/public/images/editor/arrow-line-1.svg:3`<br>`apps/web/public/images/editor/arrow-line-2.svg:2`<br>`apps/web/public/images/editor/arrow-start-0.svg:2`<br>`apps/web/public/images/editor/arrow-start-1.svg:2`<br>`apps/web/public/images/editor/arrow-start-2.svg:2`<br>`apps/web/public/images/editor/arrow-start-3.svg:2`<br>`apps/web/public/images/editor/arrow-start-4.svg:2`<br>`apps/web/public/images/editor/arrow-start-5.svg:2`<br>`apps/web/public/images/editor/checkbox-check.svg:2`<br>`apps/web/public/images/editor/eyedropper.svg:3`<br>`apps/web/public/images/editor/node-filter.svg:3,4,5,6`<br>`apps/web/public/images/editor/node-httpRequest.svg:3,4,5,6,7,8,9,10,11`<br>`apps/web/public/images/editor/node-if.svg:3`<br>`apps/web/public/images/editor/node-limit.svg:3`<br>`apps/web/public/images/editor/node-manualTrigger.svg:3,4,5`<br>`apps/web/public/images/editor/node-output.svg:3,4`<br>`apps/web/public/images/editor/node-set.svg:3,4,5`<br>`apps/web/public/images/editor/node-settings-back.svg:2`<br>`apps/web/public/images/editor/node-sort.svg:3`<br>`apps/web/public/images/editor/node-splitOut.svg:2`<br>`apps/web/public/images/editor/participant.svg:3`<br>`apps/web/public/images/editor/select.svg:3`<br>`apps/web/public/images/editor/shape-0.svg:3`<br>`apps/web/public/images/editor/shape-1.svg:3`<br>`apps/web/public/images/editor/shape-10.svg:3`<br>`apps/web/public/images/editor/shape-11.svg:3`<br>`apps/web/public/images/editor/shape-12.svg:3`<br>`apps/web/public/images/editor/shape-13.svg:3`<br>`apps/web/public/images/editor/shape-14.svg:3`<br>`apps/web/public/images/editor/shape-15.svg:3`<br>`apps/web/public/images/editor/shape-16.svg:3`<br>`apps/web/public/images/editor/shape-17.svg:3`<br>`apps/web/public/images/editor/shape-18.svg:3`<br>`apps/web/public/images/editor/shape-19.svg:3`<br>`apps/web/public/images/editor/shape-2.svg:3`<br>`apps/web/public/images/editor/shape-3.svg:3`<br>`apps/web/public/images/editor/shape-4.svg:3`<br>`apps/web/public/images/editor/shape-5.svg:3`<br>`apps/web/public/images/editor/shape-6.svg:3`<br>`apps/web/public/images/editor/shape-7.svg:3`<br>`apps/web/public/images/editor/shape-8.svg:3`<br>`apps/web/public/images/editor/shape-9.svg:3`<br>`apps/web/public/images/editor/text-bold.svg:3`<br>`apps/web/public/images/editor/text-bullets.svg:3`<br>`apps/web/public/images/editor/text-center.svg:3`<br>`apps/web/public/images/editor/text-font-menu.svg:3`<br>`apps/web/public/images/editor/text-justify.svg:3`<br>`apps/web/public/images/editor/text-left.svg:3`<br>`apps/web/public/images/editor/text-link.svg:3`<br>`apps/web/public/images/editor/text-right.svg:3`<br>`apps/web/public/images/editor/text-strike.svg:3`<br>`apps/web/public/images/navigation/board-add.svg:3`<br>`apps/web/public/images/navigation/board-favorite-active.svg:3`<br>`apps/web/public/images/navigation/board-favorite.svg:3`<br>`apps/web/public/images/navigation/board-more.svg:3`<br>`apps/web/public/images/navigation/cross.svg:3`<br>`apps/web/public/images/navigation/grid.svg:3`<br>`apps/web/public/images/navigation/home.svg:3`<br>`apps/web/public/images/navigation/menu-edit.svg:3`<br>`apps/web/public/images/navigation/menu-rename.svg:3`<br>`apps/web/public/images/navigation/menu-trash.svg:3`<br>`apps/web/public/images/navigation/settings.svg:3`<br>`apps/web/public/images/navigation/user.svg:3`<br>`apps/web/src/features/workflow/components/AnnotationPanel.tsx:37,38,57,70,80`<br>`apps/web/src/features/workflow/components/ArrowPanel.tsx:8,19`<br>`apps/web/src/features/workflow/components/ColorEditor.tsx:4`<br>`apps/web/src/features/workflow/components/data-viewer/dataViewer.css:93`<br>`apps/web/src/features/workflow/components/editorChrome.css:7,24,190,197,421,426,497,546,555`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:746,752,758,776,793,796,803,822,834,873,892`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:8,18,21,25,29,30`<br>`apps/web/src/features/workflow/nodes/StickyNoteNode.tsx:157`<br>`apps/web/src/features/workflow/templates/TemplateCards.tsx:40`<br>`apps/web/src/features/workflow/templates/instantiate.ts:563,1068`<br>`apps/web/src/styles/global.css:3`<br>`apps/web/src/styles/workspacePages.css:173` |
| `#465BDF` | `#465bdf` | `border-top-color: #465bdf;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:529` |
| `#4A5E7A` | `#4a5e7a` | `color: #4a5e7a;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:126` |
| `#4C6287` | `#4c6287` | `color: #4c6287;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:173` |
| `#52657F` | `#52657f` | `color: #52657f;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:185` |
| `#5368D8` | `#5368d8` | `border: 2px solid #5368d8;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:821` |
| `#555555` | `#555555` | `troke-selected, var(--xy-edge-stroke-selected-default, #555555));` | `apps/web/src/features/workflow/components/editorChrome.css:216` |
| `#555B65` | `#555B65` | `33Z" stroke-width="1.2" stroke-linecap="round" stroke="#555B65"/&gt;`<br>`333" stroke-width="1.2" stroke-linecap="round" stroke="#555B65"/&gt;` | `apps/web/public/images/editor/search.svg:3,4`<br>`apps/web/public/images/navigation/board-search.svg:2,3` |
| `#59677D` | `#59677d` | `color: #59677d;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:39` |
| `#5B3299` | `#5b3299` | `.dv-json-key { color:#5b3299; }.dv-json-string { color:#7b2cbf; }.dv-json-number { color:#087` | `apps/web/src/features/workflow/components/data-viewer/dataViewer.css:58` |
| `#6159DC` | `#6159dc` | `className="separator"&gt;/&lt;/span&gt;&lt;Globe2 size={18} color="#6159dc" /&gt;&lt;span&gt;HTTP Request&lt;/span&gt;&lt;/div&gt;` | `apps/web/src/features/workflow/nodes/httpRequest/HttpRequestEditor.tsx:61` |
| `#616874` | `#616874` | `.board-card small { color: #616874; }` | `apps/web/src/styles/global.css:200` |
| `#625629` | `#625629` | `le.color ?? (style.kind === "sticky" &#124;&#124; !style.kind ? "#625629" : "#444445");`<br>`color: #625629;` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:37`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:787`<br>`apps/web/src/styles/global.css:18` |
| `#636B77` | `#636b77` | `color: #636b77;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:490` |
| `#63748C` | `#63748c` | `color: #63748c;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:458` |
| `#64748B` | `#64748b` | `total" : ""}', labelShowBg: true, labelStyle: { fill: "#64748b", fontSize: 11 }, style: { ...edge.style, stroke: count ? "#16a3`<br>`.dv-copy { color:#64748b; font-size:10px; padding:2px 4px; margin-left:auto; }` | `apps/web/src/features/workflow/components/WorkflowEditor.tsx:1925`<br>`apps/web/src/features/workflow/components/data-viewer/dataViewer.css:15,19,20,56`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:535,546,568,872` |
| `#657CA2` | `#657ca2` | `color: #657ca2;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:325` |
| `#666666` | `#666` | `color: #666;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:385` |
| `#666B74` | `#666b74` | `color: #666b74;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:178` |
| `#666C76` | `#666c76` | `color: #666c76;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:154` |
| `#666F80` | `#666f80` | `color: #666f80;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:769` |
| `#686868` | `#686868` | `or-collaborator-list small { margin-left: auto; color: #686868; white-space: nowrap; }` | `apps/web/src/features/workflow/components/editorChrome.css:551` |
| `#687280` | `#687280` | `color: #687280;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:562` |
| `#6876BB30` | `#6876bb30` | `box-shadow: 0 8px 28px #6876bb30;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:823` |
| `#69C08D` | `#69c08d` | `kflow-node .true-port { --port: #9ee5bb; --port-hover: #69c08d; --port-active: #98e2b7; }` | `apps/web/src/styles/global.css:289` |
| `#6BF0B6` | `#6bf0b6` | `.editor-avatar-1 { background: #6bf0b6; }` | `apps/web/src/features/workflow/components/editorChrome.css:536` |
| `#6D3CA2` | `#6d3ca2` | `color: #6d3ca2;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:430` |
| `#6E6225` | `#6e6225` | `.nce-pin-status { color:#6e6225; }` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:855` |
| `#6F83BE` | `#6f83be` | `data-kind=httpRequest], [data-kind=set]) { --node-ink: #6f83be; }` | `apps/web/src/styles/global.css:277` |
| `#728199` | `#728199` | `color: #728199;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:159` |
| `#737B89` | `#737b89` | `color: #737b89;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:517` |
| `#747986` | `#747986` | `color: #747986;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:103` |
| `#758297` | `#758297` | `color: #758297;` | `apps/web/src/styles/global.css:394` |
| `#7646CE` | `#7646ce` | `color: #7646ce;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:440` |
| `#777777` | `#777` | `itor-search-empty { margin: 0; font-size: 12px; color: #777; }`<br>`color: #777;` | `apps/web/src/features/workflow/components/editorChrome.css:508`<br>`apps/web/src/features/workflow/components/httpRequestEditor.css:645`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:502,783` |
| `#785A1F` | `#785a1f` | `color: #785a1f;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:499` |
| `#797F8B` | `#797f8b` | `color: #797f8b;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:247` |
| `#7A8598` | `#7a8598` | `color: #7a8598;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:138` |
| `#7B2CBF` | `#7b2cbf` | `.dv-json-key { color:#5b3299; }.dv-json-string { color:#7b2cbf; }.dv-json-number { color:#087c4a; }.dv-json-literal { color:#ad` | `apps/web/src/features/workflow/components/data-viewer/dataViewer.css:58` |
| `#7B879B` | `#7b879b` | `color: #7b879b;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:247` |
| `#7C86E9` | `#7c86e9` | `outline-color: #7c86e9;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:264` |
| `#818995` | `#818995` | `stroke-linecap="round" stroke-linejoin="round" stroke="#818995"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:4` |
| `#81AFDF` | `#81afdf` | `.ns-status[data-state=loading] { color: #81afdf; }`<br>`.workflow-node[data-state=success] { border-color: #81afdf; }` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:505`<br>`apps/web/src/styles/global.css:281` |
| `#82570B` | `#82570b` | `color: #82570b;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:726` |
| `#848B95` | `#848b95` | `color: #848b95;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:402` |
| `#85858D` | `#85858d` | `; height: 12px; background: #d8eeff; border: 1px solid #85858d; }`<br>`export const templateBorderColor = "#85858d";` | `apps/web/src/features/workflow/components/editorChrome.css:338`<br>`apps/web/src/features/workflow/templates/catalog.ts:35` |
| `#858C9A` | `#858c9a` | `color: #858c9a;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:829` |
| `#858C9B` | `#858c9b` | `color: #858c9b;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:677` |
| `#865766` | `#865766` | `color: #865766;` | `apps/web/src/features/workflow/components/editorChrome.css:243` |
| `#8693A3` | `#8693a3` | `color: #8693a3;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:275` |
| `#8793A6` | `#8793a6` | `color: #8793a6;`<br>`dding:4px 9px; font-size:10px; line-height:1.45; color:#8793a6; }` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:112,854` |
| `#8990A0` | `#8990a0` | `color: #8990a0;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:316` |
| `#8995A6` | `#8995a6` | `color: #8995a6;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:62` |
| `#8997A7` | `#8997a7` | `color: #8997a7;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:369` |
| `#8A96A5` | `#8A96A5` | `84" stroke-width="1.15" stroke-linecap="round" stroke="#8A96A5"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:13` |
| `#8B97A7` | `#8b97a7` | `color: #8b97a7;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:204` |
| `#8D99A8` | `#8d99a8` | `color: #8d99a8;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:119` |
| `#8E92A0` | `#8e92a0` | `color: #8e92a0;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:339` |
| `#8FA5F5` | `#8fa5f5` | `.editor-avatar-2, .editor-avatar-more { background: #8fa5f5; }` | `apps/web/src/features/workflow/components/editorChrome.css:537` |
| `#90949E` | `#90949e` | `color: #90949e;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:588` |
| `#965700` | `#965700` | `.priority-badge.priority-medium { color: #965700; border-color: #e9cdab; background: #fff3e2; }` | `apps/web/src/styles/workspacePages.css:58` |
| `#97E1EE` | `#97E1EE` | `{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;`<br>`{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:57,80`<br>`apps/web/src/features/workflow/components/ArrowPanel.tsx:8` |
| `#98E2B7` | `#98e2b7` | `--port: #9ee5bb; --port-hover: #69c08d; --port-active: #98e2b7; }` | `apps/web/src/styles/global.css:289` |
| `#991B1B` | `#991b1b` | `color: #991b1b;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:487` |
| `#999999` | `#999` | `color: #999;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:327` |
| `#9B2335` | `#9b2335` | `.registration-error { margin: 0; color: #9b2335; font-size: 13px; }`<br>`.team-menu button.team-menu-danger { color: #9b2335; }` | `apps/web/src/styles/global.css:514`<br>`apps/web/src/styles/workspacePages.css:43,57` |
| `#9CA3AF` | `#9ca3af` | `, style: { ...edge.style, stroke: count ? "#16a34a" : "#9ca3af" } };` | `apps/web/src/features/workflow/components/WorkflowEditor.tsx:1925` |
| `#9DB7E0` | `#9db7e0` | `border: 1px dashed #9db7e0;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:312` |
| `#9EE5BB` | `#9ee5bb` | `.workflow-node .true-port { --port: #9ee5bb; --port-hover: #69c08d; --port-active: #98e2b7; }` | `apps/web/src/styles/global.css:289` |
| `#A33434` | `#a33434` | `.editor-run-cancel { color: #a33434; }` | `apps/web/src/features/workflow/components/editorChrome.css:600` |
| `#A89541` | `#A89541` | `29" stroke-width="1.15" stroke-linecap="round" stroke="#A89541"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:8` |
| `#A8DAFF` | `#A8DAFF` | `"#B3EFBD", "#B3F4EF", "#A8DAFF", "#D3BDFF", "#FFA8DB"];` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:27` |
| `#AADBC8` | `#AADBC8` | `{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;`<br>`{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:57,80`<br>`apps/web/src/features/workflow/components/ArrowPanel.tsx:8`<br>`apps/web/src/features/workflow/components/ColorEditor.tsx:4` |
| `#AD4B10` | `#ad4b10` | `json-number { color:#087c4a; }.dv-json-literal { color:#ad4b10; }` | `apps/web/src/features/workflow/components/data-viewer/dataViewer.css:58` |
| `#AEB9C8` | `#AEB9C8` | `V38C95 35.7909 93.2091 34 91 34Z" fill="white" stroke="#AEB9C8"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:10` |
| `#B1B1B7` | `#B1B1B7` | `= "var(--xy-edge-stroke, var(--xy-edge-stroke-default, #B1B1B7))";`<br>`export const templateLineColor = "#B1B1B7";` | `apps/web/src/features/workflow/components/ArrowEdge.tsx:10`<br>`apps/web/src/features/workflow/templates/catalog.ts:34` |
| `#B1B6C3` | `#b1b6c3` | `dle" && &lt;div className="empty"&gt;&lt;Code2 size={38} color="#b1b6c3" /&gt;&lt;b&gt;No output data&lt;/b&gt;&lt;span&gt;按 Execute step 取得公開資料&lt;/span&gt;&lt;/div&gt;` | `apps/web/src/features/workflow/nodes/httpRequest/HttpRequestResultPanel.tsx:32` |
| `#B2C8F6` | `#B2C8F6` | `FF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;`<br>`FF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:57,80`<br>`apps/web/src/features/workflow/components/ArrowPanel.tsx:8`<br>`apps/web/src/features/workflow/components/ColorEditor.tsx:4` |
| `#B3EFBD` | `#B3EFBD` | `"#B3EFBD", "#B3F4EF", "#A8DAFF", "#D3BDFF", "#FFA8DB"];` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:27` |
| `#B3F4EF` | `#B3F4EF` | `"#B3EFBD", "#B3F4EF", "#A8DAFF", "#D3BDFF", "#FFA8DB"];` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:27` |
| `#B42318` | `#b42318` | `.nce-pin-error { color:#b42318; }` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:856` |
| `#B4DFC6` | `#b4dfc6` | `border: 1px solid #b4dfc6;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:734` |
| `#B67514` | `#b67514` | `color: #b67514;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:558` |
| `#B6A63A` | `#b6a63a` | `ndition-operand[data-field-drop] { outline: 1px dashed #b6a63a; outline-offset: 3px; }`<br>`ding: 4px 8px; background: #fffdf2; border: 1px dashed #b6a63a; border-radius: 8px; color: #444445; font-size: 12px; }` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:874,892` |
| `#B7798D` | `#b7798d` | `stroke: #b7798d;` | `apps/web/src/features/workflow/components/editorChrome.css:234` |
| `#B84B4B` | `#b84b4b` | `color: #b84b4b;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:230` |
| `#B93D27` | `#b93d27` | `color: #b93d27;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:571` |
| `#B9C9E7` | `#B9C9E7` | `5C88 13.8954 87.1046 13 86 13Z" fill="#E3EAFB" stroke="#B9C9E7"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:15` |
| `#BC3245` | `#bc3245` | `color: #bc3245;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:393` |
| `#BCBCC9` | `#bcbcc9` | `.dv-schema-label .dv-type { color: #bcbcc9; font: inherit; white-space: nowrap; }`<br>`-control::placeholder { color: var(--text-placeholder, #bcbcc9); opacity: 1; }` | `apps/web/src/features/workflow/components/data-viewer/dataViewer.css:41`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:14,15,32`<br>`apps/web/src/styles/global.css:8,279,288` |
| `#BCCBE4` | `#bccbe4` | `border: 1px solid #bccbe4;` | `apps/web/src/styles/global.css:406` |
| `#BE354A` | `#be354a` | `color: #be354a;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:285` |
| `#BED9C7` | `#bed9c7` | `ity-badge.priority-low { color: #286b43; border-color: #bed9c7; background: #e9f4ed; }` | `apps/web/src/styles/workspacePages.css:59` |
| `#C03B3B` | `#c03b3b` | `color: #c03b3b;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:285` |
| `#C8CCD344` | `#c8ccd344` | `box-shadow: 0 1px 4px #c8ccd344;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:188` |
| `#C9C941` | `#c9c941` | `.workflow-node[data-kind=manualTrigger] { --node-ink: #c9c941; border-radius: 38px 8px 8px 38px; }` | `apps/web/src/styles/global.css:275` |
| `#CAB935` | `#cab935` | `--secondary-interaction-text: #cab935;` | `apps/web/src/styles/global.css:15` |
| `#CB4646` | `#cb4646` | `color: #cb4646;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:281` |
| `#CFD8E6` | `#cfd8e6` | `border: 1px solid #cfd8e6;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:233` |
| `#D1D5DF` | `#d1d5df` | `color: #d1d5df;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:80` |
| `#D3BDFF` | `#D3BDFF` | `"#B3EFBD", "#B3F4EF", "#A8DAFF", "#D3BDFF", "#FFA8DB"];` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:27` |
| `#D3D9E6` | `#d3d9e6` | `background-image: radial-gradient(#d3d9e6 1px, transparent 1px);` | `apps/web/src/features/workflow/components/httpRequestEditor.css:806` |
| `#D3DEEB` | `#d3deeb` | `border: 1px solid #d3deeb;`<br>`border: 1px solid #d3deeb;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:445`<br>`apps/web/src/styles/global.css:433` |
| `#D4865D` | `#d4865d` | `flow-node .false-port { --port: #eab091; --port-hover: #d4865d; --port-active: #eab091; }` | `apps/web/src/styles/global.css:290` |
| `#D4D4D8` | `#d4d4d8` | `rgin-left:9px; padding-left:9px; border-left:1px solid #d4d4d8; min-width:0; }` | `apps/web/src/features/workflow/components/data-viewer/dataViewer.css:11` |
| `#D8DEFB` | `#d8defb` | `border: 3px solid #d8defb;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:528` |
| `#D8EEE4` | `#d8eee4` | `"#d8eee4", "#f4e0f1", "#d9e9f1", "#f2e8cd", "#dceeed", "#f5dce5",` | `apps/web/src/features/workflow/templates/instantiate.ts:23` |
| `#D8EEFF` | `#d8eeff` | `u button span { width: 16px; height: 12px; background: #d8eeff; border: 1px solid #85858d; }`<br>`const blue = "#d8eeff";` | `apps/web/src/features/workflow/components/editorChrome.css:338`<br>`apps/web/src/features/workflow/templates/catalog.ts:41` |
| `#D8F8E7` | `#d8f8e7` | `background: #d8f8e7;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:550` |
| `#D9E9F1` | `#d9e9f1` | `"#d8eee4", "#f4e0f1", "#d9e9f1", "#f2e8cd", "#dceeed", "#f5dce5",` | `apps/web/src/features/workflow/templates/instantiate.ts:23` |
| `#D9F7F4` | `#d9f7f4` | `const cyan = "#d9f7f4";` | `apps/web/src/features/workflow/templates/catalog.ts:42` |
| `#DADDE4` | `#dadde4` | `border: 1px solid #dadde4;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:650` |
| `#DBDBE0` | `#DBDBE0`、`#dbdbe0` | `stroke-linecap="round" stroke-linejoin="round" stroke="#DBDBE0"/&gt;`<br>`stroke-linecap="round" stroke-linejoin="round" stroke="#DBDBE0"/&gt;` | `apps/web/public/images/editor/arrow-unlink-0.svg:2`<br>`apps/web/public/images/editor/color-back.svg:3`<br>`apps/web/public/images/navigation/list.svg:3`<br>`apps/web/src/features/workflow/components/WorkflowEditor.tsx:2014`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:873`<br>`apps/web/src/styles/global.css:6` |
| `#DBE2EC` | `#dbe2ec` | `border-bottom: 1px solid #dbe2ec;`<br>`background: #dbe2ec;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:24,88` |
| `#DCE0E6` | `#dce0e6` | `border: 1px solid #dce0e6;`<br>`border: 1px solid #dce0e6;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:448,471,712,920` |
| `#DCE0E8` | `#dce0e8` | `border: 1px solid #dce0e8;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:797` |
| `#DCE3F8` | `#dce3f8` | `"#e9dff5", "#fae3d3", "#dce3f8", "#f6dfd9", "#edf1d0", "#e6dcf0",` | `apps/web/src/features/workflow/templates/instantiate.ts:22` |
| `#DCEEED` | `#dceeed` | `"#d8eee4", "#f4e0f1", "#d9e9f1", "#f2e8cd", "#dceeed", "#f5dce5",` | `apps/web/src/features/workflow/templates/instantiate.ts:23` |
| `#DD3333` | `#d33` | `color: #d33;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:93` |
| `#DDE2ED` | `#dde2ed` | `border-bottom: 2px solid #dde2ed;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:873` |
| `#DEDFE5` | `#dedfe5` | `border: 1px solid #dedfe5;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:604` |
| `#DEF5E3` | `#def5e3` | `menu button[data-flow-type="start"] span { background: #def5e3; border-radius: 50%; }`<br>`const green = "#def5e3";` | `apps/web/src/features/workflow/components/editorChrome.css:339`<br>`apps/web/src/features/workflow/templates/catalog.ts:43` |
| `#DFD16A` | `#dfd16a` | `background: #dfd16a;`<br>`border-color: #dfd16a;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:765,766`<br>`apps/web/src/styles/global.css:11` |
| `#DFE2E8` | `#dfe2e8` | `border: 1px solid #dfe2e8;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:583` |
| `#DFE3E8` | `#dfe3e8` | `padding: 0 12px; border: 1px solid #dfe3e8; border-radius: 4px;`<br>`--search-border: #dfe3e8;` | `apps/web/src/features/workflow/components/editorChrome.css:194`<br>`apps/web/src/styles/global.css:9` |
| `#E05454` | `#E05454`、`#e05454` | `" x2="22.4697" y2="1.46967" stroke-width="1.5" stroke="#E05454"/&gt;`<br>`.ns-status[data-state=error] { color: #e05454; }` | `apps/web/public/images/editor/shape-no-color.svg:4`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:507,884`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:31`<br>`apps/web/src/styles/global.css:7,280`<br>`apps/web/src/styles/workspacePages.css:9,10` |
| `#E0E3E7` | `#e0e3e7` | `border-right: 1px solid #e0e3e7;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:127` |
| `#E0E4E9` | `#e0e4e9` | `border: 1px solid #e0e4e9;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:258` |
| `#E0E5ED` | `#e0e5ed` | `border: 1px solid #e0e5ed;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:272` |
| `#E0E5F0` | `#e0e5f0` | `border: 1px solid #e0e5f0;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:782` |
| `#E1E6EA` | `#e1e6ea` | `border: 1px solid #e1e6ea;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:268` |
| `#E2E4E9` | `#e2e4e9` | `border-bottom: 1px solid #e2e4e9;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:146` |
| `#E2E8F0` | `#e2e8f0` | `border: 1px solid #e2e8f0;`<br>`border: 1px solid #e2e8f0;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:252,337,526,584,594,640,644`<br>`apps/web/src/styles/global.css:417,428,445` |
| `#E2EAF6` | `#e2eaf6` | `border: 1px solid #e2eaf6;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:183` |
| `#E3B7BD` | `#e3b7bd` | `ty-badge.priority-high { color: #9b2335; border-color: #e3b7bd; background: #f9e9eb; }` | `apps/web/src/styles/workspacePages.css:57` |
| `#E3E5E9` | `#e3e5e9` | `border-bottom: 1px solid #e3e5e9;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:47` |
| `#E3EAFB` | `#E3EAFB` | `8 23.1046 88 22V15C88 13.8954 87.1046 13 86 13Z" fill="#E3EAFB" stroke="#B9C9E7"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:15` |
| `#E5E7EF` | `#e5e7ef` | `border: 1px solid #e5e7ef;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:292` |
| `#E6D33F` | `#e6d33f` | `--primary-pressed: #e6d33f;` | `apps/web/src/styles/global.css:12` |
| `#E6DCF0` | `#e6dcf0` | `#e9dff5", "#fae3d3", "#dce3f8", "#f6dfd9", "#edf1d0", "#e6dcf0",` | `apps/web/src/features/workflow/templates/instantiate.ts:22` |
| `#E6E6E6` | `#E6E6E6` | `const palette = ["#FFFFFF", "#E6E6E6", "#FFAFA3", "#FFD3A8", "#FFE299",` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:26` |
| `#E6E8EC` | `#e6e8ec` | `border-top: 1px solid #e6e8ec;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:720` |
| `#E6E8ED` | `#e6e8ed` | `border: 1px solid #e6e8ed;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:689` |
| `#E7E8ED` | `#e7e8ed` | `border: 1px solid #e7e8ed;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:487` |
| `#E7E9EF` | `#e7e9ef` | `border-bottom: 1px solid #e7e9ef;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:619` |
| `#E7ECF3` | `#e7ecf3` | `border-bottom: 1px solid #e7ecf3;`<br>`border-top: 1px solid #e7ecf3;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:105,136,151,366` |
| `#E8E8E9` | `#E8E8E9`、`#e8e8e9` | `ect x="1.5" y="4.5" width="6" height="15" rx="1" fill="#E8E8E9"/&gt;`<br>`width="13" height="15" rx="1" stroke-width="4" stroke="#E8E8E9" mask="url(#stroke0_554_1874)"/&gt;` | `apps/web/public/images/navigation/open-nav.svg:2,6`<br>`apps/web/src/components/ui/checkbox.css:12,20`<br>`apps/web/src/features/workflow/components/arrowPanel.css:4,14`<br>`apps/web/src/features/workflow/components/data-viewer/dataViewer.css:1,2,4,6,60,81,90`<br>`apps/web/src/features/workflow/components/editorChrome.css:191,418,493,545`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:749,772,775,790,801,827,833,851,857`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:35`<br>`apps/web/src/features/workflow/templates/catalog.ts:46`<br>`apps/web/src/features/workflow/templates/instantiate.ts:745`<br>`apps/web/src/styles/global.css:5,288` |
| `#E8E8ED` | `#e8e8ed` | `width: 1px; height: 28px; flex-shrink: 0; background: #e8e8ed; margin: 0 5px; }` | `apps/web/src/features/workflow/components/editorChrome.css:529` |
| `#E8EAF0` | `#e8eaf0` | `border: 1px solid #e8eaf0;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:662` |
| `#E9CDAB` | `#e9cdab` | `-badge.priority-medium { color: #965700; border-color: #e9cdab; background: #fff3e2; }` | `apps/web/src/styles/workspacePages.css:58` |
| `#E9DFF5` | `#e9dff5` | `"#e9dff5", "#fae3d3", "#dce3f8", "#f6dfd9", "#edf1d0", "#e6dcf0",` | `apps/web/src/features/workflow/templates/instantiate.ts:22` |
| `#E9E9EE` | `#e9e9ee` | `border: 1px solid #e9e9ee; border-radius: 16px; background: #fff;` | `apps/web/src/features/workflow/components/editorChrome.css:513` |
| `#E9EBEF` | `#e9ebef` | `border-top: 1px solid #e9ebef;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:463` |
| `#E9F4ED` | `#e9f4ed` | `w { color: #286b43; border-color: #bed9c7; background: #e9f4ed; }` | `apps/web/src/styles/workspacePages.css:59` |
| `#EA6B64` | `#EA6B64` | `stroke-linecap="round" stroke-linejoin="round" stroke="#EA6B64"/&gt;`<br>`stroke-linecap="round" stroke-linejoin="round" stroke="#EA6B64"/&gt;` | `apps/web/public/images/editor/nodes.svg:3,4,5,6,7` |
| `#EAB091` | `#eab091` | `.workflow-node .false-port { --port: #eab091; --port-hover: #d4865d; --port-active: #eab091; }`<br>`--port: #eab091; --port-hover: #d4865d; --port-active: #eab091; }` | `apps/web/src/styles/global.css:290` |
| `#EAF1FF` | `#eaf1ff` | `background: #eaf1ff;`<br>`background: #eaf1ff;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:541`<br>`apps/web/src/styles/global.css:458` |
| `#EBB6B6` | `#ebb6b6` | `border: 1px solid #ebb6b6;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:228` |
| `#ECD779` | `#ECD779` | `7C39 15.3431 37.6569 14 36 14Z" fill="#FFF0A0" stroke="#ECD779"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:5` |
| `#ECEEF1` | `#eceef1` | `border-bottom: 1px solid #eceef1;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:299` |
| `#ECEEF3` | `#eceef3` | `background: #eceef3;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:109` |
| `#EDE186` | `#EDE186`、`#ede186` | `2.4912 25.8164 21.6206 25.3751L17.5095 23.2915Z" fill="#EDE186" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="roun`<br>`border-color: var(--accent, #ede186);` | `apps/web/public/images/navigation/board-favorite-active.svg:3`<br>`apps/web/src/components/ui/checkbox.css:25,26,32`<br>`apps/web/src/features/workflow/components/arrowPanel.css:15`<br>`apps/web/src/features/workflow/components/data-viewer/dataViewer.css:10,55,59`<br>`apps/web/src/features/workflow/components/editorChrome.css:20,196,425,501,552,555`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:215,756,757,797,817,818,821,858,883`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:17,24`<br>`apps/web/src/styles/global.css:10` |
| `#EDF0F3` | `#edf0f3` | `p: 9px; padding-bottom: 12px; border-bottom: 1px solid #edf0f3; }`<br>`12px; scrollbar-width: thin; scrollbar-color: #e8e8e9 #edf0f3; }` | `apps/web/src/features/workflow/components/editorChrome.css:63,493` |
| `#EDF1D0` | `#edf1d0` | `"#e9dff5", "#fae3d3", "#dce3f8", "#f6dfd9", "#edf1d0", "#e6dcf0",` | `apps/web/src/features/workflow/templates/instantiate.ts:22` |
| `#EDF7FF` | `#edf7ff` | `["#edf7ff", "#edf9f0", "#fdf0f6", "#edfafa"][i]));`<br>`["#edf7ff", "#edf9f0", "#fdf0f6"][i]));` | `apps/web/src/features/workflow/templates/catalog.ts:71,106,136` |
| `#EDF9F0` | `#edf9f0` | `["#edf7ff", "#edf9f0", "#fdf0f6", "#edfafa"][i]));`<br>`["#edf7ff", "#edf9f0", "#fdf0f6"][i]));` | `apps/web/src/features/workflow/templates/catalog.ts:71,106,136` |
| `#EDFAFA` | `#edfafa` | `["#edf7ff", "#edf9f0", "#fdf0f6", "#edfafa"][i]));`<br>`["#edf7ff", "#edfafa", "#edf9f0", "#fff8e3"][i], "note"));` | `apps/web/src/features/workflow/templates/catalog.ts:71,136` |
| `#EEEEEE` | `#eee` | `border-bottom: 1px solid #eee;`<br>`border-bottom: 1px solid #eee;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:672`<br>`apps/web/src/styles/global.css:455` |
| `#EEF0F5` | `#eef0f5` | `border-right: 1px solid #eef0f5;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:620` |
| `#EFF0F4` | `#eff0f4` | `background: #eff0f4;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:165` |
| `#F0F1F4` | `#f0f1f4` | `ntFill !== "transparent" ? pastel(parentFill, 0.42) : "#f0f1f4";` | `apps/web/src/features/workflow/templates/instantiate.ts:93` |
| `#F0FBF4` | `#f0fbf4` | `background: #f0fbf4;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:735` |
| `#F1D29A` | `#f1d29a` | `border: 1px solid #f1d29a;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:724` |
| `#F1D48C` | `#f1d48c` | `border: 1px solid #f1d48c;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:497` |
| `#F1F3FF` | `#f1f3ff` | `background: #f1f3ff;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:312` |
| `#F1F4FA` | `#f1f4fa` | `background: #f1f4fa;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:781` |
| `#F2E8CD` | `#f2e8cd` | `"#d8eee4", "#f4e0f1", "#d9e9f1", "#f2e8cd", "#dceeed", "#f5dce5",` | `apps/web/src/features/workflow/templates/instantiate.ts:23` |
| `#F2EAFB` | `#f2eafb` | `background: #f2eafb !important;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:429` |
| `#F3A8AC` | `#F3A8AC` | `{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;`<br>`{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:57,80`<br>`apps/web/src/features/workflow/components/ArrowPanel.tsx:8`<br>`apps/web/src/features/workflow/components/ColorEditor.tsx:4` |
| `#F3F4F8` | `#f3f4f8` | `background: #f3f4f8;`<br>`background: #f3f4f8;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:456,928` |
| `#F3F5F7` | `#f3f5f7` | `background: #f3f5f7;` | `apps/web/src/styles/global.css:503` |
| `#F3F7FC` | `#f3f7fc` | `background: #f3f7fc;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:182` |
| `#F4E0F1` | `#f4e0f1` | `"#d8eee4", "#f4e0f1", "#d9e9f1", "#f2e8cd", "#dceeed", "#f5dce5",` | `apps/web/src/features/workflow/templates/instantiate.ts:23` |
| `#F4F5F8` | `#f4f5f8` | `background: #f4f5f8;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:382` |
| `#F4F6F9` | `#f4f6f9` | `background-color: #f4f6f9;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:805` |
| `#F58F8F` | `#f58f8f` | `.editor-avatar-0 { background: #f58f8f; }` | `apps/web/src/features/workflow/components/editorChrome.css:535` |
| `#F5C8D2` | `#f5c8d2` | `border: 1px solid #f5c8d2;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:399` |
| `#F5DCE5` | `#f5dce5` | `#d8eee4", "#f4e0f1", "#d9e9f1", "#f2e8cd", "#dceeed", "#f5dce5",` | `apps/web/src/features/workflow/templates/instantiate.ts:23` |
| `#F5DF73` | `#F5DF73`、`#f5df73` | `{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;`<br>`{["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =&gt;` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:57,80`<br>`apps/web/src/features/workflow/components/ArrowPanel.tsx:8`<br>`apps/web/src/features/workflow/components/ColorEditor.tsx:4`<br>`apps/web/src/features/workflow/components/arrowPanel.css:13`<br>`apps/web/src/features/workflow/components/editorChrome.css:56`<br>`apps/web/src/styles/global.css:16` |
| `#F5E677` | `#f5e677` | `--secondary-pressed-bg: #f5e677;` | `apps/web/src/styles/global.css:14` |
| `#F5F5F5` | `#F5F5F5`、`#f5f5f5` | `="0.5" y="0.5" width="23" height="23" rx="3.5" stroke="#F5F5F5"/&gt;`<br>`dding: 0 10px; border: 1px solid var(--surface-subtle, #f5f5f5); border-radius: 8px; font: inherit; font-size: 12px; }` | `apps/web/public/images/editor/shape-no-color.svg:3`<br>`apps/web/src/features/workflow/components/arrowPanel.css:3,7,9`<br>`apps/web/src/features/workflow/components/editorChrome.css:6,496`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:800,810,873`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:4,36,41`<br>`apps/web/src/styles/global.css:4` |
| `#F5F7FA` | `#f5f7fa` | `background: #f5f7fa;` | `apps/web/src/styles/global.css:469` |
| `#F6DFD9` | `#f6dfd9` | `"#e9dff5", "#fae3d3", "#dce3f8", "#f6dfd9", "#edf1d0", "#e6dcf0",` | `apps/web/src/features/workflow/templates/instantiate.ts:22` |
| `#F6F7FA` | `#f6f7fa` | `background: #f6f7fa;`<br>`background: #f6f7fa;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:4,630` |
| `#F8EEA8` | `#f8eea8` | `.template-card:hover { background: #f8eea8; }`<br>`--secondary-hover-bg: #f8eea8;` | `apps/web/src/features/workflow/components/editorChrome.css:424`<br>`apps/web/src/styles/global.css:13` |
| `#F8F9FB` | `#f8f9fb` | `background: #f8f9fb;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:131` |
| `#F8FBFF` | `#f8fbff` | `background: #f8fbff;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:314` |
| `#F9E9EB` | `#f9e9eb` | `h { color: #9b2335; border-color: #e3b7bd; background: #f9e9eb; }` | `apps/web/src/styles/workspacePages.css:57` |
| `#FAE3D3` | `#fae3d3` | `"#e9dff5", "#fae3d3", "#dce3f8", "#f6dfd9", "#edf1d0", "#e6dcf0",` | `apps/web/src/features/workflow/templates/instantiate.ts:22` |
| `#FAF3BD` | `#faf3bd` | `.board-visibility { background: #faf3bd; padding: 2px 8px; line-height: 18px; border-radius: 6px; font-s`<br>`--port: #e8e8e9; --port-hover: #bcbcc9; --port-active: #faf3bd; background: var(--port); border: 1px solid white; border-radius` | `apps/web/src/styles/global.css:209,288` |
| `#FAFAFA` | `#fafafa` | `background: #fafafa;`<br>`background: #fafafa;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:486,635` |
| `#FAFBFC` | `#FAFBFC`、`#fafbfc` | `&lt;path id="Vector" d="M112 0H0V72H112V0Z" fill="#FAFBFC"/&gt;`<br>`background: #fafbfc;` | `apps/web/public/images/navigation/board-preview.svg:3`<br>`apps/web/src/features/workflow/components/httpRequestEditor.css:135`<br>`apps/web/src/styles/global.css:196` |
| `#FBE0ED` | `#fbe0ed` | `w-menu button[data-flow-type="end"] span { background: #fbe0ed; border-radius: 50%; }`<br>`const pink = "#fbe0ed";` | `apps/web/src/features/workflow/components/editorChrome.css:341`<br>`apps/web/src/features/workflow/templates/catalog.ts:45` |
| `#FCFDFF` | `#fcfdff` | `background: #fcfdff;`<br>`background: #fcfdff;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:256,386` |
| `#FDF0F6` | `#fdf0f6` | `["#edf7ff", "#edf9f0", "#fdf0f6", "#edfafa"][i]));`<br>`["#edf7ff", "#edf9f0", "#fdf0f6"][i]));` | `apps/web/src/features/workflow/templates/catalog.ts:71,106` |
| `#FEE2E2` | `#fee2e2` | `background: #fee2e2;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:486` |
| `#FFA8DB` | `#FFA8DB` | `"#B3EFBD", "#B3F4EF", "#A8DAFF", "#D3BDFF", "#FFA8DB"];` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:27` |
| `#FFAFA3` | `#FFAFA3` | `const palette = ["#FFFFFF", "#E6E6E6", "#FFAFA3", "#FFD3A8", "#FFE299",` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:26` |
| `#FFD3A8` | `#FFD3A8` | `const palette = ["#FFFFFF", "#E6E6E6", "#FFAFA3", "#FFD3A8", "#FFE299",` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:26` |
| `#FFD6CE` | `#ffd6ce` | `border: 1px solid #ffd6ce;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:570` |
| `#FFE299` | `#FFE299` | `alette = ["#FFFFFF", "#E6E6E6", "#FFAFA3", "#FFD3A8", "#FFE299",` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:26` |
| `#FFF0A0` | `#FFF0A0` | `9 34.6569 39 33V17C39 15.3431 37.6569 14 36 14Z" fill="#FFF0A0" stroke="#ECD779"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:5` |
| `#FFF0ED` | `#fff0ed` | `background: #fff0ed;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:569` |
| `#FFF1DC` | `#fff1dc` | `background: #fff1dc;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:557` |
| `#FFF1F3` | `#fff1f3` | `background: #fff1f3;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:398` |
| `#FFF2A8` | `#FFF2A8`、`#fff2a8` | `kgroundColor ?? (style.kind === "shape" ? "#FFFFFF" : "#FFF2A8");`<br>`--note-bg: #fff2a8;` | `apps/web/src/features/workflow/components/AnnotationPanel.tsx:36`<br>`apps/web/src/styles/global.css:17` |
| `#FFF2C5` | `#fff2c5` | `u button[data-flow-type="decision"] span { background: #fff2c5; transform: rotate(45deg) scale(.75); }`<br>`const yellow = "#fff2c5";` | `apps/web/src/features/workflow/components/editorChrome.css:340`<br>`apps/web/src/features/workflow/templates/catalog.ts:44` |
| `#FFF3B5` | `#FFF3B5` | `3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3Z" fill="#FFF3B5" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="rou` | `apps/web/public/images/editor/sticky.svg:3` |
| `#FFF3E2` | `#fff3e2` | `m { color: #965700; border-color: #e9cdab; background: #fff3e2; }` | `apps/web/src/styles/workspacePages.css:58` |
| `#FFF4F5` | `#fff4f5` | `background: #fff4f5;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:286` |
| `#FFF8E3` | `#fff8e3` | `["#edf7ff", "#edfafa", "#edf9f0", "#fff8e3"][i], "note"));` | `apps/web/src/features/workflow/templates/catalog.ts:136` |
| `#FFF8EB` | `#fff8eb` | `background: #fff8eb;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:725` |
| `#FFF9E9` | `#fff9e9` | `background: #fff9e9;` | `apps/web/src/features/workflow/components/httpRequestEditor.css:498` |
| `#FFFDF2` | `#fffdf2` | `ex; align-items: center; padding: 4px 8px; background: #fffdf2; border: 1px dashed #b6a63a; border-radius: 8px; color: #444445;` | `apps/web/src/features/workflow/components/nodeConfigEditor.css:892` |
| `#FFFFFF` | `#fff`、`#FFFFFF` | `background: var(--surface, #fff) center / 24px 24px no-repeat;`<br>`const palette = ["#FFFFFF", "#E6E6E6", "#FFAFA3", "#FFD3A8", "#FFE299",` | `apps/web/src/components/ui/checkbox.css:14`<br>`apps/web/src/features/workflow/components/AnnotationPanel.tsx:26,36,46,57,80`<br>`apps/web/src/features/workflow/components/ArrowPanel.tsx:8`<br>`apps/web/src/features/workflow/components/ColorEditor.tsx:4`<br>`apps/web/src/features/workflow/components/data-viewer/dataViewer.css:92`<br>`apps/web/src/features/workflow/components/editorChrome.css:23,497,513,555`<br>`apps/web/src/features/workflow/components/httpRequestEditor.css:37,270,447,908`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:23,92,274,483,745,832`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:7`<br>`apps/web/src/features/workflow/nodes/StickyNoteNode.tsx:157`<br>`apps/web/src/styles/global.css:2,533`<br>`apps/web/src/styles/workspacePages.css:9,224` |

### 15.2 函式色值、透明色及漸層色標

| 色值 | 原寫法 | 宣告／用途線索 | 全部來源檔案與行號 |
| --- | --- | --- | --- |
| `rgb(0 0 0 / 14%)` | `rgb(0 0 0 / 14%)` | `background-image: linear-gradient(135deg, rgb(0 0 0 / 14%) 50%, var(--surface) 50%);` | `apps/web/src/styles/global.css:324` |
| `rgb(245 245 245 / .3)` | `rgb(245 245 245 / .3)` | `radial-gradient(ellipse at center, rgb(245 245 245 / .3), var(--surface-subtle)),` | `apps/web/src/styles/global.css:495` |
| `rgb(255 255 255 / .8)` | `rgb(255 255 255 / .8)` | `border: 1px solid var(--surface-active); background: rgb(255 255 255 / .8);` | `apps/web/src/styles/workspacePages.css:241` |
| `rgb(68 68 69 / .28)` | `rgb(68 68 69 / .28)` | `.board-dialog::backdrop { background: rgb(68 68 69 / .28); backdrop-filter: blur(3px); }` | `apps/web/src/styles/global.css:240` |
| `rgb(68 68 69 / .32)` | `rgb(68 68 69 / .32)` | `.avatar-crop-dialog::backdrop { background: rgb(68 68 69 / .32); backdrop-filter: blur(3px); }` | `apps/web/src/styles/workspacePages.css:191` |
| `rgb(81 71 34 / 10%)` | `rgb(81 71 34 / 10%)` | `box-shadow: 0 4px 4px rgb(81 71 34 / 10%); font-family: var(--font-chinese);` | `apps/web/src/components/ui/floatingMenu.css:13` |
| `rgba(32,34,53,.08)` | `rgba(32,34,53,.08)` | `box-shadow: 0 4px 16px rgba(32,34,53,.08); overflow-x: auto;` | `apps/web/src/features/workflow/components/editorChrome.css:514` |
| `rgba(81, 71, 34, .149)` | `rgba(81, 71, 34, .149)` | `ow__node.dragging .sticky-note { box-shadow: 0 3px 8px rgba(81, 71, 34, .149); }` | `apps/web/src/styles/global.css:313` |
| `rgba(81, 71, 34, .302)` | `rgba(81, 71, 34, .302)` | `w__node.dragging .sticky-note { box-shadow: 0 8px 16px rgba(81, 71, 34, .302); }` | `apps/web/src/styles/global.css:314` |

### 15.3 命名色與繼承圖示色

| 色值 | 原寫法 | 宣告／用途線索 | 全部來源檔案與行號 |
| --- | --- | --- | --- |
| `black` | `black` | `&lt;path d="M20 21H33ZM20 26H29Z" fill="black"/&gt;`<br>`&lt;path d="M74 42H89ZM74 47H84Z" fill="black"/&gt;` | `apps/web/public/images/navigation/board-preview.svg:7,12`<br>`apps/web/src/features/workflow/components/colorEditor.css:8` |
| `blue` | `blue` | `background: linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red); }` | `apps/web/src/features/workflow/components/colorEditor.css:6` |
| `currentColor` | `currentColor` | `-webkit-text-fill-color: currentColor;`<br>`ent-view-icon { width: 24px; height: 24px; background: currentColor; mask: center / contain no-repeat; }` | `apps/web/src/features/workflow/components/nodeInputStates.css:37`<br>`apps/web/src/styles/global.css:132,283` |
| `cyan` | `cyan` | `4px; background: linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red); }` | `apps/web/src/features/workflow/components/colorEditor.css:6` |
| `lime` | `lime` | `ius: 4px; background: linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red); }` | `apps/web/src/features/workflow/components/colorEditor.css:6` |
| `magenta` | `magenta` | `round: linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red); }` | `apps/web/src/features/workflow/components/colorEditor.css:6` |
| `red` | `red` | `border-radius: 4px; background: linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red); }`<br>`inear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red); }` | `apps/web/src/features/workflow/components/colorEditor.css:6` |
| `transparent` | `transparent` | `r-radius: 7px; color: var(--text-primary); background: transparent; cursor: pointer;`<br>`background: transparent; color: inherit; font: 400 16px var(--font-chinese); white-space` | `apps/web/src/components/ui/floatingMenu.css:4,18`<br>`apps/web/src/features/workflow/components/AnnotationPanel.tsx:46,56,69`<br>`apps/web/src/features/workflow/components/colorEditor.css:7,8`<br>`apps/web/src/features/workflow/components/data-viewer/dataViewer.css:3,46,117`<br>`apps/web/src/features/workflow/components/editorChrome.css:8,75,162,197,462,518,557`<br>`apps/web/src/features/workflow/components/httpRequestEditor.css:99,171,177,593,806`<br>`apps/web/src/features/workflow/components/markdownText.css:17`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:34,161,498,533,657,675,851,872`<br>`apps/web/src/features/workflow/components/nodeInputStates.css:34`<br>`apps/web/src/features/workflow/nodes/StickyNoteNode.tsx:129`<br>`apps/web/src/features/workflow/templates/instantiate.ts:93,105`<br>`apps/web/src/styles/global.css:85,159,211,212,265,328,331,336,343,352,358,496`<br>`apps/web/src/styles/workspacePages.css:41,103,119,206,232` |
| `white` | `white` | `&lt;rect width="23" height="19" fill="white"/&gt;`<br>`&lt;rect width="23" height="19" fill="white"/&gt;` | `apps/web/public/images/editor/arrow-line-0.svg:7`<br>`apps/web/public/images/editor/arrow-line-1.svg:7`<br>`apps/web/public/images/editor/eyedropper.svg:7`<br>`apps/web/public/images/editor/text-link.svg:7`<br>`apps/web/public/images/navigation/board-add.svg:7`<br>`apps/web/public/images/navigation/board-preview.svg:10,19`<br>`apps/web/public/images/navigation/open-nav.svg:3`<br>`apps/web/public/images/navigation/zap.svg:3`<br>`apps/web/src/features/workflow/components/ArrowEdge.tsx:22`<br>`apps/web/src/features/workflow/components/colorEditor.css:7,8,9`<br>`apps/web/src/features/workflow/components/editorChrome.css:42,66,260,288,318,331,375,386,404,417,545`<br>`apps/web/src/features/workflow/components/httpRequestEditor.css:75,187,229,257,291,304,585,606,651,661,691,715,735,750,798,820,834,924`<br>`apps/web/src/features/workflow/components/nodeConfigEditor.css:70,238`<br>`apps/web/src/features/workflow/nodes/httpRequest/HttpRequestEditor.tsx:68`<br>`apps/web/src/styles/global.css:288,405,453` |
| `yellow` | `yellow` | `der-radius: 4px; background: linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red); }` | `apps/web/src/features/workflow/components/colorEditor.css:6` |

### 15.4 動態色彩與透明度

使用者可輸入自訂 HEX，顏色選擇器依 HSV 換算 HEX、以動態 HSL 畫出色相平面；近期色與物件顏色亦會從儲存資料載入。opacity、fillOpacity、strokeOpacity 及素材透明度會影響最終顯示，不能只憑 HEX 推定像素顏色。currentColor 取自所在元素文字色。SVG 的 fill="none"／stroke="none" 保留無填色／無描邊語意。

動態函式來源：

- `apps/web/src/features/workflow/components/ColorEditor.tsx:78 hsl(${point.h} 100% 50%)`
