# OVERDRIVE 給 Codex 的介面實作規格

## Open Graph 分享預覽（已確認）

封面圖最新覆寫：og:image 與 image:type／width／height／alt 已加入共用 openGraphProperties，供原始 HTML 與 SPA 同步使用。中英文分別使用使用者提供的 openGraph-zh-TW.png／openGraph-en.png；公開體驗白板使用既有預覽 renderer 與預設 graph 產生 demo-board.png。依使用者確認，正式白板及本機草稿本次使用品牌備援，私人預覽另做主動分享功能。固定 1200 × 630 PNG；絕對網址沿用 browser-security.settings.json 的第一個正式網域，不反射 Host 或使用權杖。og:generate／og:check 驗證 PNG 與尺寸，完整文案及圖片對應見 open-graph.md。本段取代下方「不加入封面圖」。

依切版規格與[分享預覽文案](./open-graph.md)，使用共用 openGraph 路由設定及既有 translations／t 產生 24 種頁面的中英文標題、說明、locale、type 與 site_name，不加入封面圖。分享語言由網址第一個 lang 決定，僅 en 使用英文，其餘預設繁體中文；與既有使用者偏好及動態分頁標題獨立。Vite 直接產生 HTML，Nginx 使用生成的 01-open-graph.conf 替換同一個 metadata 區塊；SPA 換頁同步更新，不額外讀取私人資源。文案／路由變動執行 og:generate／og:check；測試涵蓋原始 HTTP、Nginx、GET／HEAD、404、語言邊界、權杖不回顯及瀏覽器切頁。完整驗收指令見切版規格。

## 瀏覽器分頁標題（已確認）

共用 PageTitles 管理主站 document.title，路由載入時先提供一般頁名；頁面透過 usePageTitle 接入既有團隊／專案／白板資料，不為標題另發請求。沿用 preferences／translations／t 支援繁中與英文及即時切換，名稱變更同步更新。總覽／付款／多人協作房間分別使用 Overview／Payment／Shared Room，動態名稱與品牌格式、24 種頁面及驗收見切版規格「瀏覽器分頁標題」。換頁及資源 404 清除舊名稱，付款入口開關不變。驗收：`node apps/web/test/browser/page-titles.browser.mjs`。

## 頁面與資源錯誤狀態（已確認）

共用 ResourceRouteGuard 以唯讀 API 驗證主要資源，確認 404 才顯示既有錯誤頁；其他狀態分別提示。保留身分隔離、暫時性錯誤下的編輯內容與局部錯誤範圍。文案使用 preferences／translations／t；登入返回限已定義站內頁面。完整契約與驗收見[錯誤處理規格](./error-handling.md)。

## 首頁英文翻譯（已確認覆寫）

首頁主視覺標題與說明、三組產品特色、三個功能分頁名稱／標題／說明／重點、範本名稱與用途／體驗入口、七組 FAQ 問答及草稿留言提醒使用既有 preferences／translations／t 提供繁中與英文。沿用既有導覽／按鈕／頁尾翻譯；翻譯 key 穩定，切換語言保留分頁選取及 FAQ 展開。主視覺中文原文保留，英文分為 Bring ideas together／Move forward as a team；覆寫舊版主標題固定中文的規則。英文主標題使用 clamp(30px, 3.2vw, 44px) 以容納文案，內容欄 min-width:0 避免手機溢出，Logo 仍依標題實際寬度量測。

依使用者指定，首屏動畫、功能示意（含專用無障礙名稱、游標、協作者、範例留言／資料）及範本縮圖內文字保留原文；此為本次翻譯範圍例外，不將其改為英文。範本名稱重用既有 key，縮圖維持原始 boardTemplates。保留 Segoe UI、英文主要按鈕 0.04em 字距、會員行為、lazy loading、動畫及鍵盤操作；不新增功能或翻譯套件。驗收 `node apps/web/test/browser/homepage-i18n.browser.mjs`、homepage-flicker／homepage-auth／homepage-member-return，涵蓋中英文初始化與切換、390／740／1440px、FAQ／分頁鍵盤操作及示意原文保留。


## 英文主要按鈕字距（已確認覆寫）

英文模式共用黃色主要按鈕（primary-button／button-link）的預設字距由 0.12em 改為 0.04em，沿用既有 preferences，同步 data-language 與共用 --primary-button-letter-spacing。中文維持 0.12em，側欄文字、字級、字重、內距、高度及圓角不變。官網 Sign up 正常字距、執行按鈕 0 字距等既有覆寫保留；白底登入樣式維持原字距。黃色註冊入口同步縮小。驗收中英文初始化與即時切換、18／20／14px 主要按鈕、手機長文案及既有覆寫不受影響。


## 介面英文字體（已確認覆寫）

介面英文優先使用本機 Segoe UI，未安裝時依序使用 Arial 與既有中文字體備援。共用 token 為 `--font-ui`，取代原 `--font-inter`；套用於官網、工作區導覽、表單、選單、節點設定與執行結果等介面，以及獨立示範商城。中文仍使用 Noto Sans TC／Microsoft JhengHei；白板物件、範本與使用者指定字型，以及程式碼等寬字體維持既有規則。不下載或嵌入英文字型檔、不新增外部字體請求；跨裝置可因本機字型不同而顯示備援字體。驗收須確認中英文、桌機／手機排版與實際英文渲染字型。

## 官網聯絡頁（2026-12-29 最新覆寫）

公開 `/contact` 使用 lazy route、共用 PublicNavbar 與 LandingFooter。首頁原 Logo 動畫 refs 保留，共用導覽沿用 accountSessionStore 驗證／重試／會員選單；聯絡頁白底 sticky 導覽，回首頁區段使用原生 /#features、/#templates、/#faq。頁尾新增聯絡入口並以 aria-current 標示，覆寫舊版不新增聯絡入口規則。內容僅單一標題、說明及透明無框 GitHub 專案區；保留間距、移除白底／外框／圓角，圖示改為提供的本機 /images/brand/github.svg，深色主題以 CSS filter 顯示白色、淺色保留原黑色及原始比例，兩個外連分別連專案與 Issues，新分頁及安全 rel；不含 Contact Us 副標、另開分頁文字、信箱及表單。使用既有 i18n，無新增依賴或資料庫異動。完整版面與驗收見切版規格「官網聯絡我們」。

## S21 工作流程執行結果

自己啟動執行時開啟面板。其他協作者只更新頁首進度，不自動開啟面板。主動查看進行中或最新完成的批次時，完成後自動展開結果一次。較舊的歷史紀錄仍預設收合。查看歷史期間收到新的執行結果時，保留目前批次及選取，個人面板提供「查看新結果」。延續既有緊湊雙欄、鍵盤操作與取消權限。
INPUT 區分實際輸入和上游預覽，Output 顯示終點收到的資料。保留空分支的切換操作、每頁筆數與指定頁碼跳轉。詳細行為及驗收見[切版規格的 S21 章節](./page-typesetting.md#s21-工作流程執行結果)。

## 首頁初始畫面穩定性（2026-12-24 最新覆寫）

登入區及各身分主視覺入口預留一致尺寸，未確認／失敗時兩個入口皆使用不可操作的中性靜態佔位，保留訪客與會員正式外觀。伺服器確認的身分共用於同分頁記憶體 store；站內返回首頁及切回分頁皆背景驗證且不先清空 UI。首次／重新整理須重新查詢，不以 localStorage 認定會員。登入、登出、session 401、跨分頁帳號變動同步狀態，舊身分回應不可覆蓋狀態及帳號儲存，並行 session 請求合併；失敗仍提供 unavailable／重試。自訂頭像解碼前及失敗時顯示預設圖，切換帳號清除舊頭像版本。首輪流程圖直接呈現待命節點，不整組或逐節點淡入；後續五段循環、550ms 切換、背景／可視範圍暫停及減少動態效果不變。本節覆寫舊首輪進場規則；完整需求及瀏覽器驗收見切版規格「首頁初始畫面穩定性」。

## 執行面板緊湊列表（2026-12-22 最新覆寫）

依使用者提供的圖二調整：執行面板採 12px 基本文字、14px 標題，執行狀態緊鄰標題，Stop／重新查詢／關閉集中於右側。執行者與完成時間在同一緊湊列中並排，窄視窗自動換行；歷史選單獨立一列並填滿剩餘寬度。左側依序逐列顯示「順序、可讀節點名稱 · 執行狀態」，收合列約 36px 高，箭頭獨立靠右，避免與名稱黏在一起；右側以上下排列的狀態、Input、Output、端口及資料檢視器呈現。執行資料檢視器使用自然內容高度，表格／JSON／Schema 不沿用編輯器的零 flex basis，單區最多 300px 後內部捲動，避免資料區被壓成零高度。底部版本／提示以 11px 緊湊資訊列排列、暫存提醒最後一列，保留大部分高度給左右資料區。此段取代前版較寬鬆的資訊間距及「收合只顯示順序與名稱」；節點展開／選取、歷史重設、完整 ID、權限與取消限制維持原規則。


## Workflow 執行面板與共用欄位（2026-12-21 最新覆寫）

本節取代舊版執行面板排列、一般輸入框／下拉控制項 8px 圓角、Focus 額外 outline，以及白板儲存提示底部置中的規則；按鈕、卡片與下拉展開選單容器不在圓角覆寫範圍。

- 標題列保留 Workflow Execution、執行狀態、Stop／重新查詢／關閉。上方只放執行者及完成時間；歷史選單為固定獨立列。中間左節點清單、右節點資料，兩區獨立捲動。底部依序放取消者、啟動／執行錯誤與提示、Board／Workflow 快照版本，暫存提醒最後。
- 清單依該次執行順序排列，預設收合且不自動選取；整列原生按鈕支援 Enter／空白鍵及可見焦點。收合 ▼、展開 ▲；展開顯示完整可換行 ID 並選取右側資料，選中列淡黃底。收合選中列清空右側；收合其他列保留選取。切換歷史或收到新批次時重設選取及展開。
- 左右名稱一致使用「節點類型 · 自訂名稱」，類型取註冊定義的可讀 name（Manual Trigger、HTTP Request、IF、Output 等）。優先採該次執行快照；缺快照時以 ID 類型／既有短前綴識別，不取目前白板名稱。自訂名稱去首尾空白；null、undefined、空字串、僅空白，以及完整等於「新節點」、該類型 creationLabel、initialLabel／displayName／name 的預設名稱只顯示類型。包含「新節點」的實際名稱保留；僅改顯示，不寫回資料。
- 右側保留狀態、耗時、沿用結果、Stale、HTTP 回應、錯誤、Input／Output 與端口、空資料提示，以及 Schema／Table／JSON、搜尋、複製、欄位設定與分頁。歷史不可用、最新啟動錯誤、目標未收到資料提示與 SharedExecutionPanel 權限及取消限制不變。
- 面板四周至少 16px，限制在可用視窗寬高內；桌機、手機及矮視窗皆適用。標題、歷史列、底部資訊獨立配置，上下長資訊在各自區域捲動；表格、JSON、長 ID 不得撐開面板。面板內捲動不帶動畫布。
- 一般文字、Email、密碼、搜尋、URL、電話、數字欄、textarea 與 select 控制項統一 4px 圓角；可編輯欄位聚焦為白底、單層 1px solid #EDE186、outline:none、box-shadow:none。錯誤紅框優先；唯讀與停用保留既有外觀。組合搜尋框由原有外層顯示焦點，內層不重複加框。保留文字、placeholder、尺寸、內距、圖示及密碼切換。
- 排除白板字級、線寬、線框粗細、物件寬高等 px 欄位、整個顏色編輯器（HEX／透明度及內外框）、按鈕、checkbox、radio、range、色票、file、畫布物件及畫布內文字編輯；維持原有專用狀態與圓角。節點條件／參數拖放提示貼合 4px 欄位，JSON 相鄰底部工具列使用對應底角。
- 訂單搜尋框與付款狀態下拉透過 global.css／inputFocus.css 套用；payments.css、搜尋／篩選／分頁及金流業務邏輯不變。首頁執行示意配合新清單欄位且保留 inert 與禁止互動限制。
- editor-durability-status 以白板可視區為定位容器，top／left 各 8px，取消 bottom 與水平置中 transform；導覽側欄變動時隨可視區移動，畫布平移／縮放不影響。寬度隨內容、最大寬度扣除左右各 8px，長文字與操作可換行。正式白板、本機草稿及臨時房間共用，儲存／同步／離線／失敗的顏色、版本、權限及操作維持原樣。

驗收：npm run check；node apps/web/test/browser/execution-panel-layout.browser.mjs；node apps/web/test/browser/shared-execution.browser.mjs。版面測試使用模擬資料涵蓋 1440×900、390×700、740×380、名稱與歷史、鍵盤、資料檢視操作、捲動、共用焦點與儲存提示幾何位置；複製按鈕可用性不等同實際剪貼簿內容驗證。正式服務的儲存／訂單及臨時房間連線須另做整合驗收。


版本：0.2 草稿  
更新日期：2026-12-06

適用對象：依使用者要求實作或維護 OVERDRIVE 介面的 Codex

本文件將設計數值、已確認覆寫、元件狀態與驗收條件整理為可執行的實作依據。只有在使用者要求實作時才執行程式或設計修改；讀取本文件本身不授權建立網站、修改 Figma、發布或更換專案架構。

人類閱讀版：[OVERDRIVE 介面樣式規格書](./OVERDRIVE-style-spec.md)。兩份文件描述同一版規格，後續修改應同步維護。

## 1 執行約束

匯出彈窗按鈕（已確認）：匯出主按鈕與關閉按鈕共用底部水平操作列，匯出在左、關閉在右，垂直置中並保留間距；沿用既有顏色、圓角、文案、忙碌狀態及操作。正式伺服器版本與目前畫面 JSON 匯出皆適用。

匯入白板圖像預覽（已確認）：有效 JSON 解析後採左側白板圖像、右側文字資訊；手機改為上圖下文。整個彈窗須完整容納於可用視窗且不可捲動，標題、檔案選擇與底部建立／關閉按鈕固定可見；中間預覽區隨剩餘高度伸縮，僅文字資訊區可垂直捲動。左側圖像及物件內文字不可捲動，沿用 BoardPreviewCanvas 與 graphRenderers 自動縮放置中，不能編輯、拖曳、開啟連結或執行 Workflow。空白或渲染失敗時顯示提示，保留文字資訊與原匯入流程；只預覽解析後記憶體資料，不建立白板或寫入儲存。本段取代先前彈窗與預覽物件文字可捲動的規則。

圖形編輯面板自動收起（已確認覆寫）：一般及範本形狀取消選取、刪除或不再是唯一編輯目標時，不保留灰化的圖形編輯快照面板；重新選取形狀時顯示該物件的最新樣式。形狀工具新增模式仍顯示面板並保留新增預設樣式。收起只釋放側欄佔位，不變更物件內容、樣式或畫布縮放；便利貼與文字原有保留面板規則不變。本段覆寫舊版形狀取消選取後保留側欄的描述。

側邊工具列緊湊配置（已確認覆寫）：依圈選的直式工具列縮短總高，由 600px 調整為 534px；一般間距由 16px 縮為約 10px，可用高度不足時壓縮至最小 4px。保留 60px 外框寬、44 × 40px 按鈕、24px 圖示、工具順序及原互動，四周安全留白保留；極低高度不足以容納全部按鈕時仍可垂直捲動。底部橫式配置維持原樣。

箭頭端點連動（已確認）：共用 ArrowPanel 在連動時僅顯示一列箭頭選項，選擇後同步設定起點與終點；解連動時顯示兩列，上列設定起點、下列設定終點。連動按鈕使用完整鏈結／斷開鏈結原始圖示、透明底及淺灰圖示，移除黑色與按下外框，保留黃色鍵盤焦點提示。標題列排列、六種箭頭選項及黃色選取外觀維持原樣，適用一般與範本連線；唯讀操作限制保留。

其他樣式欄位焦點（已確認）：形狀線框粗細、顏色編輯器 HEX 色碼與透明度、範本物件寬度／高度，以及箭頭文字大小與線寬，統一為單層 1px 邊框：Default #F5F5F5、Hover #DBDBE0、Focus #EDE186；移除內層藍色焦點框、額外 outline 及陰影，包覆式欄位由外層顯示焦點。保留原圓角、尺寸、單位、驗證及操作；停用時不套用 Hover／Focus。

字級框焦點（已確認）：`AnnotationPanel` 的 `.annotation-font-row` 保留原圓角、尺寸與操作，取消數字 input 的藍色 outline／shadow；外層包含 px 的 label 以 1px 邊框呈現 Default #F5F5F5、Hover #DBDBE0、Focus #EDE186，白底、深灰數字；停用時不套用互動邊框。保留數字增減、驗證、Enter／blur 套用。

樣式面板連結輸入列（已確認覆寫）：`AnnotationPanel.tsx`／`editorChrome.css` 共用於文字、便利貼、形狀及範本內上述物件的個別樣式面板。網址框與「套用」同列、垂直置中且保留間距；網址框可伸縮、按鈕文字完整，不重疊或溢出。網址框為白底、1px 邊框、4px 圓角、左右內距 9px，文字 Noto Sans TC Regular 400／12px、內容 #444445、提示 #BCBCC9。Default／Filled 框 #F5F5F5、Hover #DBDBE0、Focus #EDE186（取代藍框，不疊加外框或陰影）、Error #E05454（保留內容及附近錯誤提示，優先於互動狀態）；Readonly 白底、深灰框字，Disabled #E8E8E9 底／#F5F5F5 字／無可見框。「套用」按鈕維持 8px 圓角、文字置中；顏色與同面板超連結按鈕一致，採白底、淺灰邊框、深灰文字，Hover／Focus／Disabled 沿用超連結按鈕對應樣式，不使用黃色主要按鈕底色。保留點擊、Enter、網址驗證與唯讀／停用限制。4px 僅覆寫此網址框；列間距、按鈕寬度及主要／次要類型未明定，不將 332 × 43px 參考尺寸硬塞進側欄。完整需求及驗收見[樣式面板連結輸入列](./page-typesetting.md#樣式面板連結輸入列已確認覆寫)，本段不代表已完成實作。

首頁公開導覽新樣式覆寫：Grid 左右對稱欄確保 nav 真正置中，156px完整Logo／64×32px帳號入口，上下10px；移除底線，採 0 5px 6.4px 0 rgba(0,0,0,.1) 陰影。680px以下使用 BrandLogo compact（LOGO-OD.svg 32×30），Logo與帳號第一列、nav第二列；保留sticky、會員狀態與ResizeObserver錨點避讓，不改其他品牌使用處。

品牌展開元件：`components/ui/AnimatedBrandLogo.tsx`／`animatedBrandLogo.css`／`animatedBrandLogoData.ts`，素材為 `public/images/brand/animation` 的本機原始 SVG，不可引用暫時 Figma 網址。共用 CSS 以同一 200ms 延遲、1600ms 時長及 `(0.22, 0, 0.2, 1)` 曲線同步字母、遮罩、節點及連線；不使用逐幀 React 更新或多段跳轉、不新增套件。保留 SVG 本身尺寸與 O、D 路徑；根 SVG 等比例響應式縮放。支援寬度、重播、完成通知、減少動態效果、背景暫停及多實例獨立 mask ID。瀏覽器驗證：`node apps/web/test/browser/animated-brand-logo.browser.mjs`。

首頁公開導覽 sticky top 0，surface 不透明背景與 2000 層級；以實際 header 高度加 16px 更新 public-navbar-offset，features／templates／faq 採此 scroll-margin-top。ResizeObserver 卸載清理，手機換行及視窗縮放同步量測，不使用固定高度推估。

首頁頁尾使用 LandingFooter，FAQ 後方獨立 footer landmark；重用 BrandLogo／ROUTES，兩組 nav 有可存取名稱。年份讀取當年，回頂部使用可聚焦 #top 錨點，手機單欄；無新增依賴、無未提供的政策／聯絡連結。

範本橫圖最新覆寫：外層 LandingTemplates 包含限寬內容與全寬 banner 兩個相鄰容器，避免使用 100vw breakout。橫圖固定 260px 高，移除心智圖、學習地圖、使用者旅程圖縮圖及其定位／手機覆寫；保留上方免費範本與區段標題。

範本橫圖背景：與 public-hero 共用相同 token／數值，surface-subtle 底、input-border-hover 1px 點、18px 間距，鋪滿橫圖且不拉伸點陣。

白板範本橫圖內容：僅保留「還想看更多？」與黃色「立即體驗」按鈕，以 Grid 同時水平、垂直置中；標題與按鈕間距 20px，按鈕導向 /demo。桌機與手機皆維持 260px 高，無水平溢出。

首頁「白板範本」使用 LandingTemplates、現有 TemplateThumbnail 與 catalog，上方免費流程圖／組織架構圖／時間軸三欄（手機單欄）；下方為 260px 點陣入口橫圖。僅 CTA 可操作，範本授權規則不變。導覽同名並保留 #templates。

首頁 FAQ 使用獨立 LandingFaq：7 題已確認答案、原生 details／summary 同名單開、首題預設開啟。720px 置中細線列表，右側 CSS 實心三角形取代左側原生標記；鍵盤可操作、黃色焦點、減少動態效果停用旋轉過渡。不新增圖示依賴。

產品特色後三分頁示意改為純展示：內層 inert 並停用 pointer events，阻擋點擊、輸入、焦點、Hover、拖曳與縮放，外觀不灰化；只保留外側分頁互動，移除底部說明。留言作者與標記／回覆欄固定使用不同會員頭像 01／02／03，同角色一致；共用 Avatar 僅接受既有預設頭像白名單作 fallback，其他來源規則不變。

2026-12-19 產品特色分頁樣式覆寫：採文字加底線，不使用黃色選取底板或圓角；整組 1px 灰色基準線，選取項深灰字／2px accent 底線，其他次要灰字、Hover 深灰。整組置中並保留 ARIA、方向鍵／Home／End 與焦點框。

2026-12-19 第一項特色彩色活動提案：獨立 proposal 資料，七個既有物件、五條關係線；需求與點子上下匯入整理活動方案，整理／可執行判斷／安排活動分工水平對齊，「是」向右、「否」向下至補充方案細節。示意專用端點適配重用 ArrowEdge，落在可見輪廓而非感應區外緣。保留配色、外層透明、右側文案與其他特色。

2026-12-19 產品特色：使用 `ProductFeatures` 六項內容，前三項圖文交錯、後三項以留言／執行／預覽分頁切換。必須重用既有元件：白板預覽及 graphRenderers、UserAvatar、共用 CollaboratorCursor、CommentBubble／CommentDiscussion、ExecutionPanel／NodeDataViewer、PresentationControls，不另造相似外觀。示範資料隔離，留言僅記憶體 Y.Doc，無協作 Room／執行或資料寫入 API。分頁支援 ARIA 與方向鍵／Home／End，手機文字在上，整區無新增底色。完整驗收見切版規格「官網特色介紹區」。

2026-12-19 首頁操作同步：由 `heroTimeline.getBoardFrame` 統一驅動游標尖端、物件位置尺寸、連線端點及工具／選取／按住狀態，不以不同 CSS 過渡分別計算。原箭頭 SVG 熱點 (4,3) 對準操作座標；拖線由來源邊中央起線，預覽追隨尖端，目標高亮後放開固定；縮放由右下藍點起拖且全程貼點，左上固定、連線隨新高度置中。方向新增預覽與落點相同，物件拖曳保持抓取偏移。

2026-12-19 首頁游標避讓：游標使用獨立上層，不隨場景進出位移，550ms 進場完成後才開始操作；以當下插值位置計算姓名標籤，避開固定工具列並保留四邊安全區，退場前淡出。驗收涵蓋五段進出場、游標與標籤、物件控制點、箭頭及工具列陰影，桌機與手機均不可非預期裁切。

2026-12-19 首頁動畫（同日後續覆寫）：`HeroAnimation` 五段依序展示工作流成功、便利貼操作、條件分支成功、形狀延伸縮放、失敗修復。右側內容縮至 90%，保留版面佔位及左側文字、按鈕與導向。移除外層白底、邊框、額外點陣、分隔線、標語、場景標題／說明、圓點／編號及播放控制，只保留「操作示範」與物件狀態結果。節點共用 `WorkflowNodeVisual`；便利貼沿用白板 CSS，形狀沿用 SVG 輪廓。工具列選取、平移、分隔線、便利貼、文字、形狀，固定原底部置中相對位置，沿用白板外觀及選取狀態，不隨場景滑動。550ms 上滑淡出／上移淡入；保留背景分頁暫停及減少動態效果。不呼叫執行 API、不儲存示範。詳細規格與驗收見切版規格「首頁主視覺動畫」。

2026-12-18 黃色點拖線：黃色方向新增按鈕保留單擊及鍵盤新增；左鍵按住移動超過畫面 4px 時，委派到同側實際灰色 Handle 的原生拖線處理。共用預覽、驗證、端口與 onConnect，不另造線型；起點仍位於物件邊界，沿用 #B1B1B7／2px 圓角折線、既有箭頭及 12px 文字預設。拖線時隱藏新增預覽及會遮擋端口的黃色控制，放開不新增物件。Esc／pointercancel／失焦／卸載清理原生監聽、自動平移與預覽，禁止取消後新增連線。來源需單選、非編輯、具有權限且同側灰色端口可起線；群組與範本限制不放寬。完整需求與驗收見[黃色方向點拖曳連線](./page-typesetting.md#黃色方向點拖曳連線2026-12-18)。

2026-12-18 多選縮放覆寫：全選、框選及多選一般白板或範本物件時，統一提供共同外框與八向縮放，個別控制點隱藏。平時自由拉伸，Shift 才等比例並縮放文字及內部連線標籤；自由拉伸保持字級。共同比例受各物件尺寸、文字容納及 8px 字級限制，線寬及箭頭大小不變，外部物件與外部標籤不變。保留原物件種類與群組資料，不把一般物件轉成範本；批次更新沿用既有共享 graph、儲存及操作歷史。Esc 整批還原，遠端更新終止舊手勢；開始前驗證全部目標權限。此覆寫優先於舊版「多選維持既有規則」及範本四角預設等比例的描述。完整規格及驗收見[全選與多選整體縮放](./page-typesetting.md#全選與多選整體縮放2026-12-18)。

2026-12-18 白板形狀覆寫：本次使用者確認優先於下方舊版 11.1、11.3、11.4 的形狀規則。20 種形狀及未群組的範本形狀使用八向控制點，自由調整寬高；僅按住 Shift 時鎖定拖曳開始比例，支援中途切換與 Esc 取消。字級不變，全部形狀文字水平、垂直置中；依逐形狀安全矩形換行及留白，不接受會溢出的新增文字、換行或整次貼上，中文於組字完成後驗證，並檢查 Markdown 顯示結果。輸入不自動改變形狀尺寸，縮小不得裁掉既有內容；舊有超量內容保留並以原中心等比例擴大。沿用儲存、協作、復原與權限；便利貼、純文字、群組與多選規則不在本次變更範圍。同日後續確認：取消一般形狀 160px 下限，160px 僅為新增預設及內距換算基準；一般與範本單一形狀基本操作下限皆為 24px，含文字時另受容納限制。到安全區右邊界即自動換行，拉窄增加行數、拉寬減少自動換行，保留手動換行及字級；內距不得間接限制小尺寸。完整需求與驗收見 [切版規格：白板形狀自由拉伸與文字換行](./page-typesetting.md#白板形狀自由拉伸與文字換行2026-12-18)。

1. 遵守適用的上層指令、使用者最新要求與專案規則。本文件提供樣式參考，不覆寫 AGENTS.md 或技能的適用要求。
2. **節點卡片說明一律使用 12px。**此項已由使用者確認，優先於 Figma 中原有的 13px，適用於元件與所有實例。
3. 說明行高維持 19.5px，字距維持 0；不得因字級改為 12px 而自動改為 18px 行高、400 字重或其他卡片高度。
4. 除上述字級外，保留本文件的來源數值。不自動統一黃色、不將全部間距四捨五入為 4／8px 倍數、不全面增加陰影。
5. 先查看現有框架、元件與 tokens；沿用專案慣例。未指定框架，不預設 React、Vue、Tailwind 或其他依賴。
6. token 名稱是本文件提出的實作命名，不代表 Figma 已存在同名 Variables；有既有對應 token 時沿用既有名稱。
7. `referenceSizePx` 表示來源元件尺寸，不等於已核定的響應式限制。沒有依據時，不自動加入斷點、動畫、文字截斷或狀態語意。
8. 不將本文件列為建議的事項當成核定變更。只影響特定功能的未決事項，不妨礙其他已明確部分的實作。

## 2 來源定位

Figma 檔案：[OVERDRIVE 網站設計](https://www.figma.com/design/asSuQYRvW3FzgghTY7LuQS)。

| 用途                  | 節點 ID    |
| --------------------- | ---------- |
| color 空白參考區      | `14:193`   |
| button 參考區         | `14:208`   |
| icon 參考區           | `14:215`   |
| nav 參考區            | `18:718`   |
| cards 參考區          | `91:630`   |
| 導覽按鈕 btn-btn      | `18:341`   |
| 次要按鈕 btn-text     | `18:1207`  |
| 工具列按鈕 btn-tool   | `48:535`   |
| 圖示按鈕 btn-icon     | `98:332`   |
| 密碼輸入框 input-icon | `132:4247` |
| 一般輸入框 input      | `137:4279` |
| 主要按鈕 button       | `156:4378` |
| Sidebar               | `18:838`   |
| top-nav               | `34:1786`  |
| 工具面板              | `59:884`   |
| 樣式面板              | `62:1993`  |
| n8n-card              | `18:621`   |
| sticky-note           | `145:780`  |
| line-type             | `98:447`   |
| front-arrow           | `98:525`   |
| back-arrow            | `98:532`   |
| shape                 | `116:1200` |

需要重新查閱 Figma 時使用可用的 Figma 工具，先遵循相關技能。不把本次建立文件視為修改設計檔的授權。

## 3 資料約定

- JSON 中所有以 `Px` 結尾的數值單位為 px，`referenceSizePx` 順序為寬、高。
- `paddingPx` 順序為上、右、下、左。
- `lineHeightPercent: 140` 對應 CSS `line-height: 1.4`。
- `lineHeight: "auto"` 對應自然行高，Web 可使用 `normal`，不自行推定固定 px。
- `letterSpacingEm: 0.12` 對應 Figma 12% 字距，不是 12px。
- `null` 邊框表示無可見邊框，不是透明的 1px 邊框。
- 變體名稱僅描述已觀察到的狀態；`unresolved` 不代表可以自動決定業務意義。

## 4 色彩資料

```json
{
  "colors": {
    "surface": "#FFFFFF",
    "text-primary": "#444445",
    "surface-subtle": "#F5F5F5",
    "surface-active": "#E8E8E9",
    "input-border-hover": "#DBDBE0",
    "text-placeholder": "#BCBCC9",
    "search-border": "#DFE3E8",
    "accent": "#EDE186",
    "accent-hover": "#DFD16A",
    "primary-pressed": "#E6D33F",
    "secondary-hover-bg": "#F8EEA8",
    "secondary-pressed-bg": "#F5E677",
    "secondary-interaction-text": "#CAB935",
    "icon-focus-bg": "#F5DF73",
    "note-bg": "#FFF2A8",
    "note-text": "#625629",
    "version-text": "#325FE6"
  },
  "referenceOnly": {
    "showcase-nav-and-cards-bg": "#F0F0F0",
    "showcase-buttons-bg": "#F6F6F6"
  }
}
```

`referenceOnly` 不應自動映射為全域頁面或中央畫布底色。Figma 元件集的 `#9747FF` 紫色虛線邊框不得輸出到產品。

## 5 文字資料

```json
{
  "typography": {
    "topbar-title": {
      "family": "Noto Sans TC",
      "weight": 700,
      "fontSizePx": 16,
      "lineHeightPercent": 140,
      "letterSpacingEm": 0
    },
    "sidebar-item": {
      "family": "Noto Sans TC",
      "weight": 400,
      "fontSizePx": 16,
      "lineHeightPercent": 140,
      "letterSpacingEm": 0.12
    },
    "panel-title": {
      "family": "Noto Sans TC",
      "weight": 400,
      "fontSizePx": 16,
      "lineHeightPx": 27,
      "letterSpacingEm": 0.12
    },
    "editor-section-title": {
      "family": "Noto Sans TC",
      "weight": 500,
      "fontSizePx": 14,
      "lineHeight": "auto",
      "letterSpacingEm": 0.12
    },
    "node-card-title": {
      "sourceFamilies": ["Noto Sans TC", "Inter"],
      "weight": 400,
      "fontSizePx": 18,
      "lineHeightPx": 24,
      "letterSpacingEm": 0
    },
    "node-card-description": {
      "fontSizePx": 12,
      "lineHeightPx": 19.5,
      "letterSpacingEm": 0,
      "sourceFontOptions": [
        { "family": "Noto Sans TC", "weight": 100 },
        { "family": "Inter", "weight": 200 }
      ],
      "fontSizeStatus": "user-confirmed-override"
    },
    "input": {
      "family": "Noto Sans TC",
      "weight": 400,
      "fontSizePx": 12,
      "lineHeight": "auto",
      "letterSpacingEm": 0
    },
    "panel-description": {
      "family": "Noto Sans TC",
      "weight": 400,
      "fontSizePx": 12,
      "lineHeightPx": 18,
      "letterSpacingEm": 0
    },
    "node-category": {
      "family": "Inter",
      "weight": 400,
      "fontSizePx": 12,
      "lineHeightPx": 15,
      "letterSpacingEm": 0
    },
    "primary-button": {
      "family": "Inter",
      "weight": 400,
      "fontSizePx": 18,
      "lineHeight": "auto",
      "letterSpacingEm": 0.12
    },
    "secondary-button": {
      "family": "Inter",
      "weight": 500,
      "fontSizePx": 18,
      "lineHeight": "auto",
      "letterSpacingEm": 0.12
    },
    "sticky-note": {
      "family": "Noto Sans TC",
      "weight": 400,
      "fontSizePx": 14,
      "lineHeight": "auto",
      "letterSpacingEm": 0
    },
    "version-label": {
      "family": "Noto Sans TC",
      "weight": 700,
      "fontSizePx": 13,
      "lineHeightPercent": 140,
      "letterSpacingEm": 0
    },
    "logo-sample": {
      "family": "Inter",
      "weight": 800,
      "fontSizePx": 17,
      "lineHeight": "auto",
      "letterSpacingEm": 0
    }
  }
}
```

保留來源字體配置；若來源文字使用 Inter 但包含中文，需提供中文字體 fallback，避免缺字。中文統一使用 Noto Sans TC 及說明改用字重 400 均為未核定建議，不藉本文件全面替換既有字體。

## 6 按鈕資料

以下色彩字串是第 4 節的 token key；`transparent` 為透明背景。

```json
{
  "primaryButton": {
    "referenceSizePx": [116, 37],
    "visibleRadiusPx": 8,
    "typography": "primary-button",
    "border": null,
    "states": {
      "default": { "background": "accent", "text": "text-primary" },
      "hover": { "background": "accent-hover", "text": "text-primary" },
      "active": { "background": "primary-pressed", "text": "text-primary" }
    }
  },
  "secondaryButton": {
    "referenceSizePx": [118, 37],
    "visibleRadiusPx": 8,
    "typography": "secondary-button",
    "borderWidthPx": 3,
    "states": {
      "default": {
        "background": "surface",
        "border": "accent",
        "text": "accent"
      },
      "hover": {
        "background": "secondary-hover-bg",
        "border": "accent",
        "text": "secondary-interaction-text"
      },
      "active": {
        "background": "secondary-pressed-bg",
        "border": "accent",
        "text": "secondary-interaction-text"
      }
    }
  },
  "navigationButton": {
    "referenceSizePx": [206, 44],
    "radiusPx": 8,
    "paddingPx": [12, 12, 12, 12],
    "gapPx": 8,
    "iconSizePx": [20, 20],
    "typography": "sidebar-item",
    "states": {
      "default": { "background": "transparent", "text": "text-primary" },
      "hover": { "background": "surface-subtle", "text": "text-primary" },
      "active": { "background": "surface-active", "text": "text-primary" },
      "display-unresolved": {
        "background": "surface",
        "text": "surface-subtle"
      }
    }
  },
  "toolbarButton": {
    "visibleBackgroundSizePx": [44, 40],
    "visibleRadiusPx": 8,
    "iconSizePx": [24, 24],
    "referenceWrapperWidthsPx": [42, 44],
    "states": {
      "default": { "background": "transparent", "icon": "text-primary" },
      "hover": { "background": "surface-active", "icon": "text-primary" },
      "active": { "background": "accent", "icon": "surface" },
      "display-unresolved": { "background": "transparent", "iconOpacity": 0 }
    }
  },
  "iconButton": {
    "referenceSizePx": [36, 36],
    "radiusPx": 8,
    "connectorIconSizePx": [23, 19],
    "states": {
      "default": { "background": "transparent" },
      "hover": { "background": "surface-active" },
      "active": { "background": "accent-hover" },
      "focus": { "background": "icon-focus-bg" }
    }
  }
}
```

主要及次要按鈕的可見背景由內層矩形提供，勿因外層框架無 fills、圓角為 0 而輸出無底色或直角按鈕。圖示按鈕圖示沿用原資產。

原稿的 `cursor` 在本規格對應 Default；`display` 保持未決，不直接映射為 HTML disabled。`active` 不應在所有元件中一律解釋成 CSS `:active` 或持續選取狀態，需依實際元件用途確認。

## 7 輸入框資料

```json
{
  "input": {
    "referenceSizePx": [332, 43],
    "radiusPx": 8,
    "paddingPx": [0, 9, 0, 9],
    "gapPx": 7,
    "borderWidthPx": 1,
    "typography": "input",
    "variants": ["text", "password-with-visibility-icon"],
    "states": {
      "default": {
        "background": "surface",
        "border": "surface-subtle",
        "text": "text-placeholder"
      },
      "hover": {
        "background": "surface",
        "border": "input-border-hover",
        "text": "text-placeholder"
      },
      "error": {
        "background": "surface",
        "border": "#E05454",
        "text": "text-placeholder"
      },
      "focus": {
        "background": "surface",
        "border": "accent",
        "text": "text-primary"
      },
      "filled": {
        "background": "surface",
        "border": "surface-subtle",
        "text": "text-primary"
      },
      "readonly": {
        "background": "surface",
        "border": "text-primary",
        "text": "text-primary"
      },
      "disabled": {
        "background": "surface-active",
        "border": null,
        "text": "surface-subtle"
      }
    }
  }
}
```

原稿 `finish` 對應 Filled。Filled 是內容狀態，可與 Hover 或 Focus 共存，不應用 filled 樣式覆蓋正在顯示的 Focus。密碼內容預設採密碼欄位語意；原稿中用明文示範不表示正式產品應預設暴露密碼。密碼切換開關外觀尚未完整定義。

### 節點設定輸入框狀態（2026-12-07）

- 狀態樣式集中於 `nodeInputStates.css`，以 `nce-field-control` 明確套用；範圍限定節點設定及資料檢視器，避免影響 checkbox、按鈕及畫布文字編輯。
- 覆蓋 `TypedConditionEditor` 的條件左右值、固定型別、比較方式及 AND／OR 選單；`NodeConfigInputPanel`／`NodeConfigOutputPanel` 的 Run、來源、端口；`NodeDataViewer` 的搜尋、列高與每頁筆數；測試輸入及進階 JSON。
- Default／Filled 白底、#F5F5F5 邊框；Hover 依 2026-12-07 確認改為 #EDE186 邊框、#444445 文字（含提示文字及空選項）；Focus #EDE186 且無額外 outline／shadow；`aria-invalid`、`.is-error` 或原生 user-invalid 為紅框 #E05454。Readonly #444445 邊框；Disabled 灰底、淺字，維持邊框佔位但不顯示邊線。Hover 不覆蓋 Error、Readonly、Disabled。
- 已填內容維持深灰，不因失焦變成 placeholder 色；空選項與提示文字使用 #BCBCC9。錯誤優先 Focus／Hover，Disabled 不受互動狀態覆蓋。不得把 select 誤用 `:read-only`，僅判斷實際 `readonly` 屬性。
- 保留條件拖放、清除、Fixed／Expression 切換、預覽與驗證行為；移除舊 Expression 綠色外觀。條件單行最小高 43px；其他緊湊列與多行 JSON 保留既有垂直尺寸，JSON 保留等寬字體。

### 7.1 核取方塊（Checkbox）資料

來源：Figma `checkbox` 元件集，節點 `510:5713`。對照 [樣式規格第 7.1 節](./OVERDRIVE-style-spec.md#71-核取方塊checkbox)。

`NodeDataViewer.tsx` 的欄位設定使用共用 `Checkbox`。`dataViewer.css` 僅以 `.dv-field-settings input.overdrive-checkbox[type="checkbox"]` 覆寫尺寸為 13 × 13px，保留原本外距及排列，圓角與勾號依比例縮放；狀態、Disabled 及高對比模式沿用共用樣式，不更動共用 20px 規格或其他按鈕尺寸。

```json
{
  "checkbox": {
    "sourceNodeId": "510:5713",
    "visibleBoxSizePx": [20, 20],
    "radiusPx": 4,
    "borderWidthPx": 1,
    "icon": {
      "sourceComponent": "curved / check-small",
      "frameSizePx": [24, 24],
      "visibleSizePxApprox": [10, 7],
      "strokeWidthPx": 1.5,
      "color": "text-primary",
      "alignment": "center"
    },
    "states": {
      "unchecked": {
        "sourceVariant": "ticked=false",
        "background": "surface",
        "border": "surface-active",
        "showCheck": false
      },
      "hoverUnchecked": {
        "sourceVariant": "ticked=hover",
        "background": "surface-active",
        "border": "surface-active",
        "showCheck": false
      },
      "checked": {
        "sourceVariant": "ticked=true",
        "background": "accent",
        "border": "accent",
        "showCheck": true
      },
      "focus": {
        "sameAppearanceAs": "actualCheckedState",
        "focusVisibleOutline": "2px solid accent",
        "outlineOffsetPx": 2,
        "showCheck": "onlyWhenChecked",
        "changesCheckedValue": false
      }
    }
  }
}
```

實作規則：

1. 沿用現有 tokens：`surface` = `#FFFFFF`、`surface-active` = `#E8E8E9`、`accent` = `#EDE186`、`text-primary` = `#444445`。
2. 使用原生 `input[type="checkbox"]` 作為實際表單控制項，保留 `checked`、`onChange`、`name`、`value` 及既有 disabled 行為。若自訂外觀，不得以 `display: none` 移除可操作的 input；以 `label` 或 `htmlFor` 綁定標籤。
3. **2026-12-06 修正：僅 `:checked` 顯示勾號與黃底，不以 `:focus` 模擬勾選。** 聚焦不修改 `checked`、表單資料或觸發 `onChange`；點擊及空白鍵才切換實際值，Tab 僅移動焦點。鍵盤焦點以 `:focus-visible` 的 2px 黃色外框及 2px 外距表示。
4. 未勾選的 Hover 為灰底，聚焦期間也不顯示假勾號。取消勾選後須立即反映未勾選外觀，與欄位顯示／隱藏狀態一致。
5. 勾選圖示沿用 Figma 原始 `curved / check-small` 資產，不使用 Unicode 勾號或 emoji。24 × 24px 為圖示框尺寸，不可因此將可見方框放大為 24 × 24px。
6. Disabled、半選取及已勾選 Hover 的專屬外觀尚未定義，不自行新增為已核定狀態；保留既有語意及操作限制。元件集紫色虛線框不得輸出至網站。

## 8 導覽與面板資料

2026-12-17 合併後分類按鈕覆寫：依使用者最新確認，白板分類使用新版 `board-scope-button`（固定寬 112px、高 37px、13px 一般文字，選取 `is-active` 為主色黃底），保留新版位置及切換時清空團隊／專案篩選並回第 1 頁的行為，每頁 15 筆。移除舊分類區塊，不套回先前灰白分類樣式。

2026-12-17 側欄 Logo 連結覆寫：展開及收合共用連結改至 `ROUTES.home`，使用 `target="_blank"`、`rel="noopener noreferrer"`，提供另開分頁前往官網首頁的 title 及無障礙名稱；原分頁狀態與 Logo 尺寸不變。

2026-12-17 品牌標誌：共用 `BrandLogo` 使用 `public/images/brand` 的兩份原始 SVG；展開側欄及公開導覽採 `LOGO-OVERDRIVE.svg`，收合採 `LOGO-OD.svg`。側欄完整圖寬 156px、小圖 32 × 30px；公開頁面完整圖寬 180px，均等比例 contain 顯示。移除舊品牌底板與文字，連結保留原目的地且提供 OVERDRIVE 首頁的無障礙名稱。

2026-12-17 預設頭像：共用 `defaultAvatar` 依會員 ID／訪客 ID 穩定偽隨機分配會員四圖、訪客兩圖，來源為 `public/images/userimag`。`UserAvatar` 優先顯示自訂圖，失敗回退對應預設圖，保持圓形及原位置尺寸。頂欄與帳號頁、協作者、留言及專案成員清單共用。正式白板的協作狀態使用伺服器確認的會員 ID。自訂圖由白板 API 提供，讀取者與頭像帳號都須具備該白板的讀取權限。無可用身分時建立穩定訪客 UUID，儲存不可用時保留本次執行的身分。資料庫及留言格式不變。

2026-12-17 白板卡片內容預覽：`BoardCardPreview` 讀取既有授權文件，重用 `BoardPreviewCanvas` 及共用 `graphRenderers`，唯讀呈現全部可見節點與有效連線；維持原節點、範本及箭頭外觀。縮圖依區域比例及實際內容外框置中縮放，關閉格線與編輯控制，隱藏選取、游標、工具列及狀態。空白、隱藏內容、載入中、失敗及無權限使用原圖示，不沿用舊圖。以 board ID／儲存時間重建預覽，切換身分清除內容；文件只保留元件記憶體，不寫入 localStorage／IndexedDB 縮圖快取。接近畫面時載入，離開後釋放，請求最多並行四份，離頁取消並設 10 秒上限。既有卡片尺寸與收藏／更多操作不變，無資料庫結構異動。

2026-12-17 下拉收合對齊修正：啟用原生可自訂 picker 的 select 明確使用 inline-flex 及 align-items: center，箭頭靠右並垂直置中，避免文字與箭頭靠上；保留既有高度、內距與展開樣式。

2026-12-17 下拉選項統一：`selectOptions.css` 對原生單選下拉啟用 `appearance: base-select` 及 `::picker(select)`，不替換表單控制項或事件。選單沿用浮動選單的白底、8px 圓角、陰影 `0 4px 4px rgb(81 71 34 / 10%)`、上下 12px／左右 20px 內距；選項 16px、字重 400、行高 1.5、深灰文字、最小高 36px、上下 6px／左右 8px 內距、4px 圓角，選取／Hover／Focus 淺灰底。隱藏選項勾號，不新增圖示。保留收合控制項既有尺寸規則、停用、必填、表單值、鍵盤及外部關閉行為；picker 使用瀏覽器頂層，避免 Modal 遮擋，長選單可捲動。未支援瀏覽器保留原生選單，多選與列表式 select 不套用。

2026-12-17 分類按鈕尺寸覆寫：四個白板分類按鈕固定使用 `team-secondary` 的文字與盒模型（13px、原字重／字距、最小高度 37px、內距上下 5px／左右 12px、1px 邊框、8px 圓角），選取時不切換為 `primary-button`。寬度依文案決定且切換前後不變，只透過 `aria-pressed` 切換狀態色。

2026-12-17 已確認：白板清單「全部白板／未分類白板／團隊白板／專案白板」分類按鈕沿用行列切換的狀態色。未選取淺灰底 `surface-subtle`、淺灰字 `input-border-hover`、灰框 `surface-active`；選取白底與深灰字，Hover／按下灰底，鍵盤焦點沿用既有外框。不改變原本按鈕尺寸、內距、字級、間距與篩選功能。

2026-12-17 已確認：專案白板頂欄左側顯示「專案名稱 / 白板名稱」。專案名稱連至 `ROUTES.projectBoards(projectId)`，文字預設 `#BCBCC9`，Hover／鍵盤焦點 `#444445`，透明背景且無底線；字體、字級、字重、行高及字距皆繼承白板名稱設定，保留鍵盤焦點外框。分隔符號深灰且不可點擊，白板名稱保留原樣式。無所屬專案不顯示前綴；長名稱以省略號及 title 顯示完整文字，避免擠壓右側操作。

2026-12-17 已確認：共用 `.main-area` 移除原本左側 22px 外距，頂欄及主內容直接銜接 Sidebar 分隔線，展開、收合均不保留額外白色直條；頁面容器內距維持原有設定。

### 團隊與專案更多選單（2026-12-17 已確認）

團隊管理、團隊專案及外部協作專案沿用白板 `FloatingMenu`，統一白底、8px 圓角、柔和陰影、16px 深灰文字及左圖示／右文字排列。刪除項目使用相同深灰文字，保留確認視窗及權限判斷。開啟時三點切換為關閉圖示；沿用外部點擊、Esc、鍵盤方向鍵、焦點還原及 Hover／Focus 樣式。成員管理使用既有使用者圖示，編輯、重新命名及刪除沿用白板圖示資產。

### 公開／私人標籤（2026-12-17 已確認）

同日後續覆寫：暫時隱藏所有「私人」標籤，只渲染「公開」標籤。未設定亦不顯示標籤，不保留空白佔位或白板列表標籤分隔線；隱私設定、篩選及權限規則維持原有行為。以下私人外觀保留供日後恢復參考。

團隊專案與白板卡片共用 `.visibility-badge`：公開使用淡黃底 `#FAF3BD`，私人使用灰底 `#E8E8E9`；文字 `#444445`、16px、字重 500、行高 24px，內距上下 2px／左右 10px、圓角 8px、無邊框。未設定時顯示「私人」，不顯示「未設定」。專案篩選、編輯及前端新增專案預設均以私人處理；既有明確公開的專案保留公開。白板目前沒有獨立公開設定，示範白板沿用公開，其餘顯示私人；標籤不取代伺服器存取權限判斷。

```json
{
  "sidebar": {
    "expandedWidthPx": 200,
    "collapsedWidthPx": 76,
    "referenceHeightPx": 720,
    "background": "surface",
    "paddingPx": [25, 14, 18, 14],
    "gapPx": 12
  },
  "topbar": {
    "referenceWidthPx": 1042,
    "heightPx": 60,
    "paddingPx": [0, 31, 0, 31],
    "background": "surface",
    "variants": [
      "page-title",
      "board-title-collaborators-and-invite"
    ]
  },
  "rightPanel": {
    "widthPx": 320,
    "contentWidthPx": 280,
    "paddingPx": [23, 0, 23, 0],
    "gapPx": 18,
    "background": "surface",
    "referenceToolPanelHeightPx": 661,
    "referenceStylePanelHeightPx": 1204,
    "divider": { "heightPx": 1, "color": "surface-active" }
  },
  "panelSearch": {
    "referenceSizePx": [280, 36],
    "radiusPx": 4,
    "paddingPx": [0, 12, 0, 12],
    "gapPx": 8,
    "borderWidthPx": 1,
    "borderColor": "search-border",
    "background": "surface",
    "fontSizePx": 12,
    "placeholderColor": "surface-active"
  }
}
```

2026-12-17 已確認：一般頁面移除「開發版本」標籤及其佔位。`version-text` 與 `version-label` 的來源數值僅保留為歷史參考，不再要求顯示版本標籤；保留既有搜尋、通知及使用者入口行為，以及其他元件使用的共用色彩。

左右內距為 0 是右側面板外框的實測值；280px 內容應置於 320px 面板中，不代表文字貼齊面板邊緣。內側主要內容寬度差對應左右各 20px。

展開側欄 200px 與獨立導覽按鈕 206px 的寬度存在差異。不要直接嵌入造成溢位；依專案現有容器配置處理，若需變更核定尺寸則提出具體差異。頂部寬度及面板高度是稿面參考值，響應式斷點與收合條件未核定。

### 節點設定頂欄執行狀態（n8n-state）

- `NodeConfigEditor.tsx` 的 `.ns-status` 以 `data-state` 對應 Figma `510:5814`；統一樣式位於 `nodeConfigEditor.css`，移除原本頂欄一律灰色的覆寫。
- 顯示對應為：未執行 →「尚未執行」#777777；執行中／`running` → `loading` #81AFDF；`success` → `success` #33B9B2；`failed`／`error` → `error` #E05454。
- 執行中優先於「待重新測試」；後者保留灰色與完整文字。取消等未定義狀態保留 API 文案，執行紀錄與取消操作不改變。
- 字體 Noto Sans TC Regular 400、12px／14px，寬 57px、置中、字距 0、無背景／邊框／內距；待重新測試可依內容加寬。

### 資料檢視器欄位設定按鈕

`NodeDataViewer.tsx` 僅將「重設欄寬」「顯示全部欄位」標記為 `.dv-settings-action`，由 `dataViewer.css` 對應 Figma `736:2084` 的預設外觀：白底、1px 灰框、5px 圓角、4px／7px 內距、11px／13px Regular 文字。事件繼續使用 `setWidths({})`、`setHidden([])`；不改其他按鈕樣式。

### Schema 欄位標籤

- `NodeDataViewer.tsx` 的 `SchemaRow` 使用 `.dv-schema-label` 包住欄位名稱、裝飾分隔線及 `.dv-type`，對應 Figma `904:487`。名稱維持 `FieldKey`，可映射時沿用 `MappableField` 的拖放與選取事件。
- 樣式集中於 `dataViewer.css`：白底、1px #E8E8E9 框、6px 圓角、4px／7px 內距、6px 間距；名稱與型別為 Noto Sans TC Regular 400、11px／13px，分別使用 #444445 與 #BCBCC9。
- 標籤寬高依內容決定；分隔線為 1 × 11px，標記 `aria-hidden`。不更動 Schema 資料產生、資料值、複製、搜尋或 Table／JSON 的文字樣式。

### 8.1 畫布、樣式側欄與控制項

`Right Side Style` 的 Tool 變體依序為 `Sticky Note`、`Text`、`Shape`、`Arrow`、`Color`，各為 320 × 660 px。畫布 `board` 的各狀態參考尺寸為 1205 × 660 px。

| 畫布狀態                                                        | 右側欄                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------- |
| `default`                                                       | 隱藏                                                     |
| `ride-style`、`ride-sticky-note`、`ride-shape`                  | 依序顯示文字、便利貼、形狀側欄                           |
| `ride-color-text`、`ride-color-sticky-note`、`ride-color-shape` | 顯示顏色面板，保留文字、便利貼或形狀來源，供返回對應側欄 |

| 控制項   | 排列與尺寸                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------- |
| 色票     | 10 個 32 × 32 px 正方形，每排 5 個。關閉「顯示色票」布林屬性時隱藏整組。圖示庫的 `color-chip` 為 16 × 16 px。 |
| 透明度   | 獨立一行，從左至右為標籤、164 px 寬的滑桿、64 px 寬的百分比欄位。                                             |
| 文字排版 | 獨立一行，按鈕各為 40 × 34 px，依序為靠左、置中、靠右、左右對齊（末行靠左）。                                 |

| 色票 | 第 1 個   | 第 2 個   | 第 3 個   | 第 4 個   | 第 5 個   |
| ---- | --------- | --------- | --------- | --------- | --------- |
| 上排 | `#FFFFFF` | `#E6E6E6` | `#FFAFA3` | `#FFD3A8` | `#FFE299` |
| 下排 | `#B3EFBD` | `#B3F4EF` | `#A8DAFF` | `#D3BDFF` | `#FFA8DB` |

四個工具（Sticky Note、Text、Shape、Arrow）的側欄頂部加入共用 `ColorOpenButton`（2026-12-08）：24 × 24px、透明底、無邊框與圓角；標題列 36px 高、間距 8px。圖示沿用 `color-back.svg`，以 mask 顯示 #DBDBE0，Hover／Focus 為 #444445，鍵盤焦點沿用黃色 2px 外框。`onBack` 在 WorkflowEditor 收起樣式欄、清除目前樣式編輯目標與新增物件模式並返回選取工具，保留物件內容與樣式。顏色編輯器的 `onBack` 維持返回來源工具。

`OpenNavButton` 與 `openNav.css` 由共用 AppLayout 管理（2026-12-08）。適用總覽、白板清單、團隊管理、專案白板、專案成員、專案編輯、設定、帳號資訊及白板工作區；不套用官網與登入註冊。按鈕 24 × 24px、透明底、無邊框與圓角，預設 #E8E8E9，Hover／Focus #444445；側欄展開／收合寬為 200／76px，文字隨之顯示／隱藏。一般桌面頁面預設展開，工作區與小螢幕預設收合；media query 斷點為 650px。保留 aria-controls、動態 aria-expanded 與操作名稱，移除工作區重複的尺寸與按鈕樣式。

三個 BoardCards 頁面的排列同步（2026-12-08）：`.board-grid` 使用 `width:100%` 與 `repeat(auto-fill,minmax(min(100%,304px),1fr))`，移除固定 992px 上限；列表使用 `minmax(0,1fr)`。標題列、操作列與卡片共用頁面內容寬度，切換圖示靠右，小螢幕允許篩選條件換行。最後一列不以 auto-fit 額外放大，保留共用卡片外觀與操作。驗收比較三頁、卡片／列表、兩種側欄狀態及手機寬度的實際右緣與水平捲動。

## 9 節點卡片資料

使用者旅程圖自動檢視（2026-12-14）：放置 journey-map 後，等待範本側欄關閉與畫布完成排版，再依新增範本 1600 × 1890 邊界計算 viewport。以實際畫布寬高扣除邊緣留白、底部工具列、儲存提示及縮圖範圍，置中完整旅程圖；最低檢視比例開放至 0.05。只調整 viewport，不更動節點尺寸、文字、位置、儲存或操作歷史，也不將遠處的既有物件納入本次縮放。之後可繼續手動縮放和平移。

拖曳預覽比例修正（2026-12-14）：`.sticky-note.sticky-drag-ghost` 明確覆寫共用便利貼的最小高度與內距，避免全域樣式載入順序使縮小後的 ghost 高度卡在 160px。螢幕寬高皆為 160 × zoom，放下後畫布尺寸維持 160 × 160；驗收同時檢查縮小、放大時的預覽寬高及新增尺寸。

便利貼側欄精簡（2026-12-14）：預覽縮為 160px，移除尺寸說明、縮減側欄間距並保留小高度捲動。填色與文字使用獨立 fieldset；未選取時僅接受背景色及透明度變更，保存在獨立預覽狀態，不寫入 graph，重新選取時載入物件設定。預覽與 ghost 共用白板紙面／投影層及折角規則，pointer 按下顯示 Hold，釋放／取消清理狀態及 grabbing 游標；ghost 折角隨畫布縮放。

側欄便利貼拖放（2026-12-13）：`StickyNoteDragPreview` 位於停用 fieldset 外，以 pointer 事件追蹤拖曳，Portal ghost 不接收指標也不寫入 graph。`WorkflowEditor` 在有效白板表面以 screenToFlowPosition（不做格線吸附）換算游標中心，扣除 80px 建立 160px 正方形便利貼；label 留空、保留樣式但排除來源連結及手動高度下限，不建立 edge。建立沿用 doAction、協作、儲存及復原／重做；ready 停用、Esc、pointercancel、失焦及元件卸載時清理拖曳監聽，放在工具列／縮圖／側欄上不建立。

側欄選取保護（2026-12-13）：`WorkflowEditor` 將保留顯示的 annotation 快照與實際編輯目標分開；只有目前唯一選取且 ID 相符的物件可寫入樣式或範本尺寸。取消選取／刪除後保留側欄快照，`AnnotationPanel` 以 disabled fieldset 灰化控制項並關閉顏色／連結子編輯器；寫入回呼再檢查 nodesRef 的即時選取狀態，防止延遲 blur 寫回舊物件。draftKind 仍僅更新新增預設樣式，返回按鈕可明確關閉側欄。

折角輪廓投影（2026-12-11）：裁切紙面外加入 `sticky-note-paper-shadow` 容器，於容器套用 drop-shadow，便條紙根層取消矩形 box-shadow。Hover 使用 0／3／4px、rgba(81,71,34,.149)，拖曳使用 0／8／8px、rgba(81,71,34,.302)；內層裁切與外層投影分開，保持陰影沿折角且不裁掉控制點。

便條紙透明折角（2026-12-11）：底色移至不可互動的 `sticky-note-paper` 背景層，Hover／拖曳時僅裁切該層的右下三角形；折角偽元素使用透明漸層。物件根層不裁切，保留外側端口、縮放控制與選取外框。

便條紙四向新增（2026-12-11）：一般延伸 planner 共用 `extendGeneralAnnotation`，接受 shape 及 sticky（含未設定 kind 的舊便條紙）。shape 回傳新物件與 edge，sticky 僅回傳新物件、不建立 edge；藍色對齊線仍由外框獨立計算。便條紙依實測尺寸保留最小 96px，範本尺寸與規則不變。新增內容留空並沿用原樣式，與既有手動端口連線功能分開。

拖曳吸附（2026-12-11）：`snapDraggedAnnotations` 以 6／zoom 容差找最近中心／邊緣，僅對拖曳的 annotation 節點施加共同平移。吸附固定啟用，不提供磁鐵開關，也不讀寫舊版 `overdrive:alignment-snap` 偏好。`WorkflowEditor` 保存拖曳原始座標，Alt 變更時可即時恢復原始位置或重新吸附，避免累積位移；最後位置沿用儲存、協作與復原／重做。排除隱藏／工作流程節點及縮放操作。

共用對齊提示（2026-12-11）：`alignmentGuides.ts` 以 templateGeometry 或 React Flow 實測外框計算，文字保留實際 40px 高度，容差為 3／zoom 畫布單位；不變更 position。`AlignmentGuideLines` 透過不可互動 SVG 顯示預覽中心線與拖曳／縮放中心及邊緣線，排除隱藏與工作流程節點。取代僅限學習／旅程範本的對齊提示，不寫入儲存、協作或操作歷史。

一般形狀四向新增（2026-12-11）：`shapeExpansion.ts` 依實測尺寸產生一般形狀與連線，沿用 annotation handle ID；不寫入 templateGeometry／templateLayout。新增形狀保存空白 label，保留文字樣式並以來源實際高度作為高度下限；不複製來源超連結。共用既有暫存 plan、預覽、避障、協作、儲存及復原機制。`TemplateExpansionPreview` 支援一般與範本尺寸及端口。一般形狀控制不受本機範本開關限制，未就緒、多選、編輯及停用物件不顯示；縮放時控制保持固定螢幕尺寸。

移除間距顯示（2026-12-10）：移除 TemplateMeasurementGuides 的 gaps／dimensions 計算與渲染，保留為 TemplateAlignmentGuides，僅在拖曳或縮放時顯示原有對齊線。刪除間距標籤、量距線與刻度樣式，不變更範本排版或儲存資料。

圓點中央對齊（2026-12-10）：`expansionButtonPosition` 固定以邊中央為 anchor，避障只增加法向外距，禁止切向位移。偽元素使用 left／top 50% 及 translate(-50%,-50%) 對齊命中區中心，確保 8px 圓點與 20px 箭頭切換不跳動。

方向圓點狀態（2026-12-10）：`.template-expand-button` 維持 28px 透明命中區，以偽元素顯示預設 8px 圓點；Hover／focus-visible／有效的 `data-expanded` 狀態下放大為 20px 圓形並顯示箭頭。只展開目前操作的方向；既有預覽與新增 plan 共用機制不變。控制位置避開便利貼、文字與形狀的 32px 端口感應區，沿用範本可新增方向。

範本新增方向預覽（2026-12-10）：`WorkflowEditor` 將既有新增計算整理為暫存 plan；Hover／Focus 時計算，點擊時沿用相同 plan，白板資料變更後舊 plan 失效。`TemplateExpansionPreview` 於 ViewportPortal 以不可互動的 SVG 顯示新增物件輪廓及連線，不加入 React Flow graph、協作文件、儲存或復原歷史。六種範本保留原方向、分支、增列／增欄及重排規則；流程圖保留類型選單，移入／聚焦選項時依所選類型更新預覽。原加號改為方向箭頭。

連線選取提示（2026-12-10）：`editorChrome.css` 在 overdrive edge 的 selected／focus／focus-visible 狀態為路徑套用 #F8EEA8 淡黃色 drop-shadow，不修改 stroke、線寬、marker 或連線資料；取消選取及失焦後由 CSS 自動移除。

連線即時顯色（2026-12-10）：`ArrowEdge` 的線條與自訂 marker 共用實際 stroke，並將 `--xy-edge-stroke-selected` 指向同一顏色，避免 React Flow 的 selected／focus 規則蓋掉色票或自訂顏色。適用一般白板與範本；沿用既有樣式更新、儲存、協作及復原／重做，不更改連線資料格式。

白板關係線（2026-12-10）：便利貼、文字、20 種形狀及解除群組後的範本物件共用四向連線規則，保留既有端口 ID。每側 source／target 重疊，閒置時只啟用 source 起線，拖曳中由 React Flow 僅啟用 target 接線；文字編輯時停用。建立時同時驗證端口、群組限制及重複線，允許白板循環關係，禁止與自動化節點互連。一般物件以 overdrive 線型建立，預設折線、#B1B1B7／2px、無起點箭頭／開放末端箭頭。執行快照排除所有白板物件及其連線。完整需求與階段範圍見《白板編輯區塊規格》CN-002 至 CN-006。

```json
{
  "nodeCard": {
    "sourceComponent": "n8n-card",
    "referenceSizePx": [278, 109],
    "radiusPx": 8,
    "panelInstanceWidthPx": 280,
    "panelHeightByDescriptionLinesPx": { "1": 90, "2": 109 },
    "paddingPx": [14, 16, 14, 16],
    "gapPx": 16,
    "background": "surface",
    "borderWidthPx": 1,
    "shadow": null,
    "structure": [["icon", "title", "add-action"], ["description"]],
    "titleTypography": "node-card-title",
    "descriptionTypography": "node-card-description",
    "variants": {
      "default": { "borderColor": "surface-subtle", "sourceVariant": "cursor" },
      "hover": {
        "borderColor": "accent",
        "sourceVariant": "hover"
      }
    }
  }
}
```

強制覆寫範例，以專案實際 selector 或元件樣式實現，不必使用下列 class 名稱：

```css
.node-card__description {
  font-size: 12px;
  line-height: 19.5px;
  letter-spacing: 0;
}
```

不得順便改為固定兩行截斷、增加高度或變更字重。若 12px 帶來實際排版問題，先檢查既有尺寸、字體載入及內容規則，再回報具體差異。工具面板內的卡片同樣採用此說明文字規格。

「可用工具」的八張卡片共用此元件，加號位於首列右側。手動觸發、HTTP 與條件判斷的說明各占兩行，其餘五張各占一行。

Hover 來源為 Components 的 `n8n-card` 元件集（`18:621`）：預設 `18:622`，Hover `18:940`。`right-side-n8n` 所有可用卡片共用相同互動，以 `:hover:not(:disabled)` 將 1px 邊框從 `surface-subtle`（`#F5F5F5`）改成 `accent`（`#EDE186`）；滑鼠離開還原。不得固定強調第一張卡片，也不得因此加入位移、縮放、陰影或改變白底、字級、間距、尺寸。保留原有鍵盤焦點提示及新增節點功能。

### 9.1 畫布上的工作流程節點

八種節點為 `HTTP`、`Trigger`、`Sorft`（排序）、`Limit`（限制）、`If`（條件判斷）、`Filter`、`Set Data`、`Output`。每種都有 `enable`、`activate`、`error`、`success` 四態。排序、限制、條件判斷的圖示隨狀態使用與標題相同的顏色。

一般連接點使用 `port`。IF 的 True 與 False 輸出分別使用 `ture-port` 與 `false-port`（沿用 Figma 命名）。三種元件各有 `cursor`、`hover`、`active` 三態，節點預設使用 `cursor`。

## 10 便條紙資料

```json
{
  "stickyNote": {
    "referenceSizePx": [160, 160],
    "radiusPx": 6,
    "paddingPx": [15, 15, 20, 15],
    "background": "note-bg",
    "textColor": "note-text",
    "typography": "sticky-note",
    "states": {
      "default": { "shadow": null, "foldedCornerVisible": false },
      "hover": {
        "shadowCss": "0 3px 8px 0 rgba(81, 71, 34, 0.149)",
        "foldedCornerVisible": true
      },
      "hold": {
        "shadowCss": "0 8px 16px 0 rgba(81, 71, 34, 0.302)",
        "foldedCornerVisible": true
      }
    }
  }
}
```

折角位於右下方，優先沿用來源資產。Hold 的完整拖曳流程及釋放行為屬未核定互動，不因存在此樣式就宣稱拖曳功能已完成。

## 11 圖示與資產

2026-12-18 箭頭標籤字級：`ArrowPanel` 的標籤輸入框右側以同列等高欄位顯示字級與 px。一般與範本新連線、未指定字級的舊連線皆預設 12px，已有明確設定不覆寫；使用既有 `labelStyle.fontSize`，8–96 整數、步進 1，Enter／blur 才提交，無效值恢復原值。保留其他 labelStyle 及所有線條設定，renderer、範本預覽、路由量測共用字級預設；背景依實際文字尺寸重算。切換目標重設輸入草稿，寫入再驗證目前選取與權限；唯讀及鎖定時兩個輸入框均 disabled。完整行為及驗收見[箭頭文字字級](./page-typesetting.md#箭頭文字字級2026-12-18)。

| 項目       | 實作依據                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------- |
| 一般圖示   | 24 × 24 參考框；圓弧線條風格                                                                      |
| 導覽圖示   | 20 × 20                                                                                           |
| 連結狀態   | `link / State` 的 `Default`、`break` 皆為 24 × 24 px。`break` 使用 `link-break` 圖示與 `gray02`。 |
| 工具列圖示 | 24 × 24                                                                                           |
| 連線選項   | 23 × 19；線型 3 種；起點與終點箭頭各 6 種                                                         |
| 圖形選項   | 20 × 20；共 20 種                                                                                 |

沿用原始 SVG 或現有專案資產；不以 emoji 或不同圖示庫風格替代。來源有手形 15 × 18、連結圖示約 24.07px 等例外，保持比例，不強制變形。不得從單一圖示推定所有圖示共用同一線寬。

正式互動控制需有可辨識名稱，且可由鍵盤操作。不可為了貼近尚未定義的狀態而移除專案既有的焦點提示、標籤或表單語意。

### 11.1 白板形狀與文字（2026-12-06 已確認）

> 本節為歷史基準。形狀 160px 下限、固定比例、舊對齊及輸入自動增高已由 2026-12-18 最新確認取代；請依[自由拉伸與文字換行完整規格](./page-typesetting.md#白板形狀自由拉伸與文字換行2026-12-18)實作與驗收。160px 仍可用作新增預設及內距比例基準。

- 形狀沿用 `shapeOptions.ts` 的 20 種 SVG 路徑，預設寬度及最小高度均為 160px；白板表面為白色。
- 預設填色 `surface`（#FFFFFF），可透過既有樣式面板改色或設為透明。面板保留白色色票。
- 邊框預設為 1px、`text-primary`（#444445）；SVG 使用 `preserveAspectRatio="none"` 及 `vector-effect="non-scaling-stroke"`，輪廓隨尺寸拉伸，線寬維持設定的 px 值。
- 文字預設 Noto Sans TC Regular 400、14px、自然行高、#444445；保留 Microsoft JhengHei 與 sans-serif 備援。
- 20 種形狀依 Figma `809:8` 的內距及文字位置，統一由 `shapeOptions.ts` 的 `shapeTextLayouts` 定義。完整數值見樣式規格 11.1 的逐形狀表格；一般及範本形狀均套用，編輯框繼承同一水平對齊。
- 文字顯示與輸入均放在 `shape-text-region` 安全文字區，依 160px 基準內距換算比例並隨輪廓尺寸縮放；折角形及星形額外避開凹角，另預留半個線寬加 2px 的邊框距離。安全區以矩形捲動容器限制文字，不裁掉四向連接點或縮放控制點。
- `useShapeTextBounds.ts` 依排版後內容／原始輸入的實測高度與捲軸寬度計算一般形狀所需尺寸。內容增加時自動增大，刪減後縮回手動尺寸下限；十字形、左右箭頭、星形以同一倍率增大寬高。字級不縮小。大字體無法在原寬度容納時，允許形狀加寬。
- 縮放控制以 `shouldResize` 檢查候選尺寸能否容納安全區內的現有文字；不足時不接受該次縮小。範本維持指定尺寸，由安全區提供捲動；Markdown、程式碼、長網址及連續英數字在區內換行，窄範本的表格或過大單字元可在區內水平捲動。
- 方形、圓角方形、文件、倒五邊形預設靠左上；折角形垂直置中、文字靠右；其餘置中。對話框維持下內距 43px。樣式面板的預設對齊與實際形狀一致，保留面板指定的字體、字級、顏色與水平對齊覆寫。
- 文字保留手動換行，長文字可自動斷行。一般形狀在顯示及編輯時均依內容增減高度，最小 160px；手動縮放高度記錄為 `config.minimumHeight`，作為後續自動高度的下限。範本物件保留既有明確尺寸，內容超出時捲動。
- 內容增加時，一般形狀優先依目前寬度換行並增高；固定比例形狀及過大單字元依上述安全區規則增大。內容減少時同步縮回，高度下限為 `max(160px, 手動設定高度)`。字級不隨形狀尺寸變動，維持各形狀對齊。編輯中切換形狀後，依新安全區重新計算文字框高度。
- 自動高度驗收：一般形狀輸入多行文字後增高，刪除後縮回 160px；手動拉高到 240px 後，文字可使高度超過 240px，刪減後縮回 240px。顯示與編輯狀態均適用，連接點及既有連線跟隨實際邊界。
- 上、下、左、右中央各有一個連接位置；感應範圍 32 × 32px，圓點 12 × 12px、`surface-active`（#E8E8E9）填色、1px 白色外框。
- 只有游標靠近該連接點、焦點位於該連接點或正在連接時顯示圓點，操作結束並離開後隱藏；已連線及無 hover 裝置也預設隱藏。位置隨形狀尺寸變動，沿用原有連線 ID 與連接規則。
- 此規格適用白板形狀，不變更便利貼及純文字的既有樣式；形狀不使用便利貼折角與陰影。
- 20 種形狀皆支援物件縮放。索引 0–14 與 19 可自由調整寬高；索引 15–18（十字形、向左箭頭、向右箭頭、星形）使用 `keepAspectRatio` 維持目前寬高比例。選取工具下，選取一般形狀後顯示四角縮放控制點，寬高最小為 160px，可放大或縮小回最小尺寸。範本單獨縮放這四種形狀也維持比例且不縮放字級；群組及多選保留既有行為。
- 拖曳以現有 React Flow 尺寸變更機制寫入節點 width／height 及手動高度下限；協作、儲存與復原／重做沿用既有共享文件與操作歷史。文字不隨物件縮放字級，四向連接點與已連接的線隨邊界重新定位；文字編輯時隱藏縮放控制點。一般形狀依內容增高；範本物件沿用既有範本尺寸、捲動及縮放操作。

### 11.2 白板文字工具（2026-12-04 已確認）

- 一般文字物件預設及最小尺寸為 160 × 40px；透明背景、6px 圓角，左右內距 15px、上下 0。
- 預設水平及垂直置中；Noto Sans TC Regular 400、14px、1.5 行高、#444445。保留使用者指定的水平對齊及其他文字樣式。
- 選取後顯示四角縮放控制點，可自由調整寬高，最小 160 × 40px；編輯時隱藏，完成後恢復。字級維持設定，文字依寬度換行。
- 顯示及編輯時均依內容自動增減高度，最低 40px；手動縮放高度記錄為 `config.minimumHeight`，作為後續自動高度的下限。範本文字保留原有尺寸與排版。
- 縮放尺寸沿用既有共享文件儲存及復原／重做；連接點與既有連線隨物件邊界移動。
- 一般文字物件的四向連接點沿用便利貼 `note-port`：感應範圍 32 × 32px、可見圓點 12 × 12px、#E8E8E9 填色、1px 白框；只在連接點 Hover、鍵盤焦點或連線中顯示，已連線及觸控裝置預設隱藏；圓點 Hover 為 #BCBCC9、連接中為 #F8EEA8。
- 保留選取時 2px #325FE6 外框及既有懸停／拖曳陰影，不顯示便利貼折角。樣式面板預設選取「置中」。

### 11.3 文字與形狀的 Markdown 編輯（2026-12-04 已確認）

- 文字物件、形狀內文與既有便利貼共用 `MarkdownText`，使用既有 `react-markdown` 與 `remark-gfm`，不新增套件。一般及範本物件均可使用 Markdown。
- 支援六級標題、粗體、斜體、刪除線、有序／無序清單、待辦清單、超連結、引用、行內程式碼、程式碼區塊、分隔線與表格；待辦清單在原始文字中修改勾選語法。
- 雙擊顯示原始 Markdown，完成編輯後顯示排版結果。一般物件以 Ctrl／Command + Enter 完成；範本沿用 Enter 完成、Shift + Enter 換行。保存原始文字，沿用既有儲存、協作及復原／重做。
- 一般文字與形狀顯示時依 Markdown 排版後的內容自動增減高度，編輯時依原始文字調整高度；保留各自最小高度及手動高度下限。範本保留既有尺寸與捲動規則。
- 四角縮放不更改基礎字級，Markdown 標題依層級以相對字級呈現；保留文字顏色、對齊、內距及既有格式面板。表格使用共用灰色邊框並在儲存格內換行，程式碼區塊可水平捲動。
- 連結共用既有處理，不將整段 Markdown 包成另一個連結；面板設定的連結另顯示「開啟連結」。沿用忽略 HTML 及不顯示圖片的設定。

### 11.4 範本文字與形狀同步（2026-12-07 已確認）

- 六種範本的內文採 Noto Sans TC Regular 400、基準 22px、1.5 行高、#444445，顯示與編輯皆水平及垂直置中。縮放沿用範本比例。
- 範本文字內距由 `getTemplateTextPadding` 共用：上下 5.5px，一般形狀左右 15px、便利貼四邊 5.5px、菱形左右 32px、流程圖圓形左右 21.75px、時間軸圓點左右 5.4px。圓形與菱形另保留輪廓內安全矩形；長內容在區內換行及捲動，不擠大物件或移動連接點。
- 流程圖開始與結束為 100 × 100px 正圓，座標分別為 (47, 250)、(1078, 250)。
- 旅程圖為 1600 × 1890px；20 張便利貼為 290 × 290px，上方標題維持 290 × 100px，各列標籤維持 210 × 112px 並與便利貼垂直置中。便利貼首列 Y=138、列距 75.5px，新增列沿用同比例間距。
- 範本預覽沿用相同資料與 1.5 行高；此節不修改連線樣式與一般白板物件的排版。

流程圖預設箭頭同步（2026-12-08）：catalog 的六條流程圖連線設為 `arrow:true`，instantiate 對應 `arrowStart:0`、`arrowEnd:1`，新增流程物件也預設開放末端箭頭。縮圖使用與 ArrowEdge 相同的 12px marker、1.3px 圓角開放箭頭路徑。保留 #B1B1B7／2px 線條、原有路徑種類與標籤，其他範本的箭頭預設不變；已儲存白板不強制覆寫。

### 11.5 付費範本與橫式解鎖視窗

完整業務規則、商品狀態及驗收以[切版與頁面規格第 16 節](./page-typesetting.md#16-付費範本與橫式解鎖視窗)為準；本節記錄實作約束，不代表功能已完成。

- 心智圖、學習地圖、使用者旅程圖各售 500 元，個人帳號一次購買永久使用；幣別待確認。
- 購買入口使用置中橫式 Modal，左側預覽、右側商品與操作，沿用現有 tokens、按鈕及圖示資產。桌面寬 800～900px 為建議值，手機改上下排列，精確斷點待確認。
- 未解鎖的範本卡片、範本內新增及複製操作開啟對應商品視窗，授權通過前不變更 graph、儲存及復原歷史。不能只鎖住卡片入口。
- 上線前既有內容可編輯但不可新增或複製；匯入的未解鎖範本僅供檢視。保留來源識別，避免解除群組繞過限制；識別資料設計待確認。
- Modal 使用可存取的對話框語意、標題、焦點限制及關閉後焦點還原；支援關閉按鈕、稍後再說、遮罩及 Esc，保留畫布位置、縮放與選取。
- 狀態涵蓋未登入、未購買、建立付款中、付款失敗、確認中、正在開通、成功與離線；成功後建議不自動補做先前被阻擋的新增。
- 已解鎖可離線使用，購買、首次確認開通及退款申請需連線；連線寫入由後端確認授權，不僅依前端顯示。
- 團隊授權為暫定；退款流程及退款後授權為建議方案，依主規格標示，不自行定案。

### 11.6 我的訂單與明細

獨立測試付款頁與設定入口預設關閉，共用 `paymentTestPageEnabled`；未開啟時 `/payment-test` 重新導向設定頁。由 `VITE_ENABLE_PAYMENT_TEST_PAGE=true` 明確開啟，沿用第 17 節的重新啟動／建置規則。

完整需求見[切版規格第 17 節](./page-typesetting.md#17-我的訂單與訂單明細)。沿用登入版型與既有色彩、輸入框、按鈕 tokens；新增樣式限定 `.orders-page`、`.order-detail-card` 及付款元件，不覆蓋其他頁面。

- 設定頁及使用者選單連結 `/orders`；桌面表格、手機卡片，保留清楚標籤與鍵盤焦點。
- 搜尋／篩選／分頁使用網址狀態，讀取結果須防止過時請求覆蓋；帳號切換不得保留前一帳號資料。
- 清單與明細均驗證 session；只查同帳號及目前環境，篩選條件綁定 SQL 參數，搜尋將 LIKE 萬用字元作為普通文字。
- 付款與開通為分開狀態；重試不重載頁面，不製造退款或已付款假狀態。

## 12 未決項目與未核定建議

| 項目       | 已知內容                                 | 不可自行認定的部分                                 |
| ---------- | ---------------------------------------- | -------------------------------------------------- |
| display    | 部分按鈕有此變體                         | 是否為 Disabled、隱藏或其他展示狀態                |
| active     | 各元件有對應外觀                         | 暫時按下或持續選取                                 |
| 工具列尺寸 | 外框 42／44px；可見背景 44px             | 全部統一後的核定尺寸                               |
| 導覽尺寸   | 按鈕 206px；側欄 200px                   | 全站最終容器配置                                   |
| 表單       | 一般與密碼輸入框各有七種外觀，包含 Error | 欄位標籤、錯誤驗證訊息、必填標記、密碼切換完整外觀 |
| 按鈕       | 主要與次要各三種外觀                     | Focus、Disabled、Loading                           |
| 響應式     | 只有所選桌面元件參考                     | 手機／平板斷點、面板遮罩與開合方式                 |
| 長文字     | 有示範內容                               | 截斷、增高、捲動與字數上限                         |
| 動態效果   | 便條紙有 Hover／Hold 外觀                | 時長、緩動及拖曳流程                               |

尚未核定的建議：卡片說明提高至字重 400、中文統一字體、黃色 tokens 合併，以及白底黃字／黃底白圖示／細字重／Disabled 文字的可讀性調整。不得默默套用；實作發現問題時附具體畫面或測量結果。

## 13 實作流程與驗收

1. 確認使用者本次授權的範圍及專案規則，查找現有樣式與元件。
2. 將本文件數值對應到現有 tokens；無對應者才依專案慣例新增。
3. 套用共用元件樣式；確保節點卡片說明的 12px 覆寫涵蓋工具面板及其他實例。
4. 依可用資產還原圖示與折角；保留可見背景層、邊框寬度與各狀態差異。
5. 做與修改範圍相稱的驗證；純樣式調整優先採畫面與 computed styles，不新增只重複常數的測試。
6. 回報修改內容、實際驗證及仍未解決的問題；僅修改本機不等於已發布或已更新 Figma。

驗收清單：

- [ ] 節點卡片說明 computed font-size 為 **12px**，line-height 為 **19.5px**，letter-spacing 為 0。
- [ ] 說明字級變更沒有連帶修改字重、卡片高度或長文字規則。
- [ ] 按鈕使用正確可見圓角；次要按鈕邊框為 3px。
- [ ] `input` 與 `input-icon` 各有七種狀態。Error 為白底、1px 紅框 `#E05454`，提示文字為 `#BCBCC9`。Read-only 與 Disabled 語意有別。
- [ ] Checkbox 可見方框為 20 × 20px、4px 圓角及 1px 邊框；未勾選、Hover、已勾選與 Focus 符合第 7.1 節，勾選使用原始圖示。
- [ ] Checkbox 聚焦時呈現已勾選外觀但不修改實際值；Tab 不觸發變更，點擊標籤及空白鍵可切換，失焦後恢復正確外觀。
- [ ] 「可用工具」卡片寬 280px，說明一行與兩行時的高度分別為 90px 與 109px。
- [ ] 核對右側樣式欄五個工具變體與畫布七個狀態，從顏色面板返回時顯示原工具側欄。
- [ ] 色票依第 8.1 節排列，關閉時整組隱藏。透明度與文字排版各自獨立一行。
- [ ] 工作流程節點、IF 分支連接點及連結圖示使用對應的變體與顏色。
- [ ] `right-side-n8n` 卡片預設為淺灰邊框，僅可用卡片 Hover 時變黃，離開後還原；第一張卡片無固定黃框，Hover 不造成版面跳動。
- [ ] 便條紙背景、文字、圓角、折角及兩種陰影符合資料。
- [ ] 沒有輸出 Figma 紫色元件集外框，也沒有把展示區底色直接設為網站背景。
- [ ] 導覽與面板未因直接套入獨立元件尺寸而產生非預期溢位。
- [ ] 沿用專案可存取性語意與焦點提示，未以未定義視覺狀態移除既有操作能力。
- [ ] 最終交付清楚區分已完成項目、實際驗證與未決項目。

### 首頁 Logo 捲動行為（2026-12-19 最新覆寫）

- 桌機寬度大於 680px：完整 OVERDRIVE Logo 起始位於主標題上方，依實際起點與導覽列位置隨捲動縮小、移入導覽列；向上捲回時還原。
- 導覽列起始透明、延續首屏點陣背景；捲動期間漸變白底及原有陰影，保留 sticky 與錨點避讓。
- 手機寬度至 680px：不播放 Logo 移動縮放，主標題上方保留靜態完整 Logo，導覽列固定使用 OD 小圖示、白底與陰影。
- 減少動態效果設定下，桌機直接使用導覽列完整 Logo，不播放移動縮放。
- 使用原有 SVG，預留 Logo 空間；保留標題、文案、按鈕及右側工作流示意動畫。捲動監聽透過 requestAnimationFrame 更新，重新量測支援視窗大小及導覽高度改變，離頁清理監聽。

首頁首屏對齊補充（2026-12-19）：桌機左右欄改為等寬、欄距 24px，水平內距 clamp(20px, 8vw, 150px)，讓文案與動畫稍微靠近。Logo 寬度依大標題實際寬度量測，沿用 SVG 原始比例與單一 scale 縮放；標題字級、說明及按鈕保持原樣。手機維持原本水平內距及上下排列，靜態 Logo 對齊標題；捲動終點仍使用導覽列原尺寸。

### 首頁效能分階段載入

- 首頁保留直接載入；其他頁面及登入後 AppLayout 使用 React.lazy，路由載入期間提供可讀取的載入狀態。
- 產品特色文字與標題保留於首頁；共用的白板、協作、留言、執行結果示意移入獨立模組，在區塊距離可視範圍 200px 時才開始載入。已載入區塊不因捲離而卸載，維持狀態。
- 示意容器預留桌機 300px、協作 328px；手機 260px、協作 288px；頁籤示意保留 480px，避免下載期間推動後續內容。
- 首屏示意動畫透過 IntersectionObserver 判斷可見範圍；完全捲離時停止計時及 CSS 動畫，返回時接續播放，不重設進度。切換分頁及減少動態效果設定沿用原規則，離頁清理 observer 與 timer。
- 尚未完成 Lighthouse 分數驗收，不將程式拆分等同於已達到 Performance 95 分。
