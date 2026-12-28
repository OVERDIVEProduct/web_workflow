# 頭像上傳驗證與資源限制

後端使用鎖定版本的 Sharp 0.35.6。圖片在自己的服務內處理，不傳送第三方。
套件及其 libvips 原生依賴仍須持續追蹤安全更新。

## 處理流程

`PUT /backend/api/account/avatar` 保留原有會員登入與來源檢查，先以帳號預留上傳名額，再讀取有大小上限的 JSON。
只接受標準 Base64 Data URL，輸入 PNG、JPEG 或 WebP，檔頭必須符合宣告格式；SVG、GIF、AVIF 等不接受。
原始圖片不寫入暫存檔或日誌，只經標準輸入交給隔離程序。

隔離程序先核對實際格式、寬高、總像素與幀數，拒絕動畫 WebP 和含 acTL 的 APNG。
PNG 必須有完整的區塊邊界及 IEND。解碼器使用 `failOn: warning`，對無法完整解碼的內容直接拒絕。
通過資訊檢查後，先完整解碼為 sRGB RGBA 像素，套用 EXIF 方向；此時尚未縮圖，避免縮圖捷徑略過損壞像素。
再從新建的 raw-pixel 輸入縮放、編碼為靜態 WebP，保留透明度；不沿用 EXIF／GPS／XMP／ICC 或檔案尾端內容。
輸出須符合大小、尺寸及 WebP 格式檢查，成功後才更新既有 `avatar_data`、`avatar_mime_type`。

共享限制維護於 `packages/shared/src/avatarLimits.js`：

| 項目 | 限制 |
| --- | --- |
| JSON 請求 | 3,000,000 bytes，包含 Base64 開銷 |
| 原始圖片 | 2 MiB |
| 原始寬、高 | 各 4096 px |
| 原始總像素 | 16,000,000 |
| 原始幀數 | 1，動畫明確拒絕 |
| 輸出 | 靜態 `image/webp`，最長邊 512 px，不放大小圖，最多 2 MiB |
| 解碼程序並行數 | 每個主 API 程序最多 2 個 |
| 額外名額／等待數 | 最多 4 個，包含尚在讀取請求的預留名額；總共最多 6 個 |
| 每帳號 | 每個主 API 程序內，最多一筆預留／等待／處理中的上傳 |
| 處理期限 | 請求讀取並完成基本驗證後，排隊、啟動隔離程序、資訊讀取、解碼與編碼合計 5 秒 |
| 原生工作執行緒／快取 | libvips 1 執行緒，不使用 Sharp 操作快取 |

請求本文的網路傳輸仍受 HTTP 伺服器既有期限約束，不包含在上述 5 秒內。
取消上傳會移除尚未執行的工作，或終止正在執行的程序；程序確定關閉後才釋放處理名額。
名額滿時立即拒絕，不建立無上限的等待佇列，也不繼續讀取該次上傳本文。

## 作業系統限制

這是隔離資源的子程序，不是完整的檔案系統或網路沙箱。
父程序不把 MySQL、OAuth、Discord 等環境金鑰或 `NODE_OPTIONS` 傳給解碼程序；也不轉送解碼器的原始 stderr。

- **Windows**：PowerShell 以 C# 輔助程式建立 Job Object，設定每程序 512 MiB committed-memory 上限、3 秒使用者 CPU 時間及最多 1 個程序。
  指派成功後才轉送圖片資料。輔助程序被終止時，kill-on-job-close 也會停止解碼程序。
  因巢狀 Job 的 CPU 時間執行行為可能不同，輔助程序另外每 50 毫秒檢查解碼器的使用者＋系統 CPU 時間，達 3 秒即終止整個 Job。
  CPU 監控可能有排程／取樣延遲，並非精確到毫秒的 CPU 封鎖；仍有主 API 的 5 秒牆鐘中止。
  .NET 編譯與輔助程序的記憶體不計入解碼器的 512 MiB，但數量同樣受並行數限制。
- **Linux**：使用 `/usr/bin/prlimit --data=536870912 --cpu=3` 啟動 Node，再以 32 MiB V8 heap 限制及原生像素限制處理。
  Linux `RLIMIT_DATA` 限制資料記憶體分配（含現代核心的相關 mmap），**不是程序總 RSS 上限**；CPU 限制涵蓋使用者及系統時間。
  Docker backend 映像安裝 `util-linux`；正式環境仍應對整個服務設定適當的 cgroup 記憶體、CPU 及程序數上限。
- 兩種平台都有主 API 管理的牆鐘期限，超時會真正終止子程序；不是單純 Promise.race 後讓 native 工作繼續跑。
- 不支援的平台、缺少 prlimit、Job Object 建立失敗或套件缺失時，頭像上傳回報服務不可用，不退回原始圖片直存。

作業系統資源耗盡／原生程序異常退出回報 `AVATAR_PROCESSING_UNAVAILABLE`。
僅此頭像請求失敗，保留原頭像，名額釋放後可重新嘗試。

## 錯誤與介面

| HTTP | 錯誤代碼 | 行為 |
| --- | --- | --- |
| 400 | `AVATAR_INVALID_IMAGE` | 損壞、截斷、Base64 無效或內容不符 |
| 415 | `AVATAR_UNSUPPORTED_FORMAT`、`AVATAR_ANIMATION_UNSUPPORTED` | 格式或動畫不支援 |
| 413 | `AVATAR_TOO_LARGE`、`AVATAR_REQUEST_TOO_LARGE`、`AVATAR_DIMENSIONS_EXCEEDED` | 檔案、請求或像素超限 |
| 429 | `AVATAR_PROCESSING_BUSY` | 帳號／服務名額已滿，附 Retry-After |
| 503 | `AVATAR_PROCESSING_TIMEOUT`、`AVATAR_PROCESSING_UNAVAILABLE` | 逾時或處理服務不可用，附 Retry-After |

前端依錯誤代碼使用既有 `t(language, key)`，在帳號頁及裁切對話框提供繁體中文與英文提示，不顯示 native 錯誤文字。
瀏覽器先檢查檔案大小、格式及圖片載入後的尺寸，維持 512 × 512 裁切；前端檢查不是後端驗證的替代品。
Canvas 以實際輸出 Blob MIME 上傳，避免瀏覽器不支援某編碼格式而回退成 PNG 時宣告錯誤 MIME。
失敗不更新頭像版本，讀檔及上傳回應會核對帳號版本。關閉、拒絕、重新選檔或離開頁面均釋放預覽 Object URL。

儲存暱稱後，個人資料 PUT 與 GET 都回傳完整的 `hasAvatar`、`hasPassword` 布林欄位。
PUT 在寫入暱稱後重新讀取帳號狀態，不更新或清除頭像欄位。前端遇到舊版省略欄位或錯誤型別時，
會先 GET 完整資料，確認身分版本及必要欄位後才更新畫面與快取；確認失敗時保留原頭像及密碼表單。
上傳頭像與儲存暱稱的操作按鈕互斥，避免彼此取消尚未完成的身分版本檢查。

## 資料與相容性

不改 Schema、Migration、Seed 或既有金鑰。成功上傳只更新原有頭像欄位。
`/images/userimag/` 的內建 SVG 不經過上傳流程，保持原樣。
既有資料庫頭像仍沿用既有受權限保護的讀取流程與 MIME，不在 GET 時重編碼，也不自動批次清理歷史資料。
若需清理歷史圖片，另行規劃備份、驗證與回復方式；新限制不代表已驗證所有舊頭像。

## 驗證與部署

```powershell
npm run test:avatars
npm run test:avatars:browser
npm run check
npm run build
```

上傳 HTTP 測試使用記憶體資料庫替身；Chrome 使用隔離 Vite 與 API 替身，不碰個人／正式資料。
資源測試會建立自己的隔離程序，驗證牆鐘中止、原生 Buffer 分配上限與 CPU 預算，不會停止現有服務。
`apps/api/test/csrf.mysql.test.js` 的成功圖片已改為真實 PNG，期望儲存 WebP；只有隔離 MySQL 驗收才執行這個測試。

套件更新後重新安裝依賴、重啟主 API，再於中英文介面測試上傳與顯示；正式部署需重建 backend 映像。
目前在 Windows 實測；本機沒有 Docker／可用 WSL Linux，Linux prlimit 與 Docker 映像需在 Linux CI／部署驗收執行上述測試，不能算已完成 Linux 實測。

Windows 驗證已包含三種真實格式、1600 萬像素邊界、損壞／截斷／動畫拒絕、方向與 metadata 清除、HTTP 錯誤不覆寫、
OS 原生記憶體／CPU 上限及強制逾時後無殘留解碼程序。Chrome 使用實際帳號頁元件，驗證中英文錯誤及 WebP 顯示。
隔離 MySQL 的實際 API 測試確認有效 PNG 轉存 WebP、GET MIME 正確、假 PNG 被拒絕且原有頭像保持不變。
個人資料回歸另確認上傳後改暱稱不改圖片內容或 MIME，無頭像／無密碼帳號仍回傳明確的 false；
中英文 Chrome 驗證儲存及重新整理後保留頭像，完整／舊版／錯誤型別回應及查詢失敗均不會誤切回預設頭像。

參考：[Sharp 安裝](https://sharp.pixelplumbing.com/install/)、[Sharp 解碼選項](https://sharp.pixelplumbing.com/api-constructor/)、
[Sharp 安全性](https://sharp.pixelplumbing.com/security/)、[Linux 資源限制](https://man7.org/linux/man-pages/man2/prlimit.2.html)。
