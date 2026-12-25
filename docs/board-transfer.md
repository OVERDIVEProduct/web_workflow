# 白板 JSON 匯入與匯出

## 匯出備份

在白板工具列選擇「匯出白板 JSON」，再按「下載備份檔」。線上白板下載已儲存的內容；本機白板下載目前內容。

「包含已固定的節點結果」對應工作流程的 Pin Data，預設不勾選。匯出不包含執行歷史、留言、成員權限或 Yjs 狀態，已識別的敏感欄位會移除。檔案仍可能包含使用者輸入的內容，分享前請自行核對。

看到「已送出白板 JSON 下載」後，請查看瀏覽器下載紀錄及檔案。這個提示代表已啟動下載，瀏覽器後續仍可能要求選擇位置或阻擋下載。

## 匯入新白板

1. 選擇「匯入白板 JSON」，開啟 OVERDRIVE 匯出的 JSON 檔，上限 8 MB。
2. 等待檔案讀取及驗證，核對白板圖像、名稱、物件、節點、連線及群組數量。預覽階段不會建立白板。
3. 按「建立新白板」。匯入會使用全新 ID，不覆蓋目前白板，也不自動執行工作流程。

視窗會說明新白板存於伺服器或本機。本機草稿不會跨裝置同步。預覽無法顯示時仍可查看文字資訊，空白白板也可匯入。既有權限、鎖定與連線限制仍適用。

## 錯誤處理

| 提示類型 | 建議操作 |
| --- | --- |
| JSON、白板格式或版本不相容 | 改選完整的 OVERDRIVE 匯出檔，或使用相容版本重新匯出。不能直接匯入任意 JSON、n8n 格式或執行結果。 |
| 無效物件、連線或跨模組參照 | 檢查來源白板並重新匯出，不要只移除個別 ID。 |
| 敏感欄位或憑證 | 移除帳密、授權標頭及敏感網址參數後再匯入。提示不會顯示原始敏感內容。 |
| 超過 8 MB | 減少資料；匯出時可取消勾選「包含已固定的節點結果」。 |
| 無法讀取檔案 | 確認可存取後重新選擇，支援重新選同一個檔案。 |
| 無法下載 | 檢查瀏覽器下載設定後重試。 |
| 登入失效、權限或白板狀態改變 | 重新登入或重新整理，確認來源白板、匯入位置及網站入口。 |
| 本機儲存失敗 | 保留原檔，檢查瀏覽器可用空間與儲存設定後重試。 |
| 無法確認伺服器匯入結果 | 關閉視窗，重新整理白板清單，確認是否已建立。此時同一視窗暫停再次送出，避免重複建立。 |

伺服器匯入或匯出請求最多等待 30 秒。連線中斷、逾時、伺服器錯誤或無效成功回應，都可能讓匯入結果無法確認，不能直接推斷「未建立」。若清單已有新白板，請直接開啟；確認沒有建立後才重新開啟匯入視窗。

## Import and export

Export an OVERDRIVE board JSON file from the board toolbar. Server boards export their saved version. Local boards export the current canvas. Pin Data is optional. History, comments, permissions, and Yjs state are excluded. Check the downloaded file before sharing it.

Import accepts OVERDRIVE board JSON files up to 8 MB. Review the preview and select **Create New Board**. Each import creates new IDs and does not replace the current board or run workflows.

If an import result is unconfirmed, close the dialog and refresh the board list before trying again. A timeout or a lost response does not prove that the server created nothing. Verify the result first to avoid duplicate boards.
