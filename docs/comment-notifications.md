# Issue #69 留言通知與 Windows 驗收

## 本機更新

本分支包含 013 留言通知、014 新手導覽及 015 分享與存取申請。請先執行 `npm.cmd run db:status:local`，只有顯示待更新時才依[組員操作手冊](DATABASE_MIGRATION_GUIDE.md#檢查與更新個人開發庫)核對個人開發庫、停寫並執行 `npm.cmd run db:update`。勿手動重跑 013。

013 新增 `comment_notifications` 和 PRIMARY、uq_comment_event、ix_inbox、ix_unread 等索引，更新單筆契約校驗碼與時間。舊留言和 Yjs 歷史保持不變，不補發舊事件。若中斷且殘留 `overdrive_s14_notifications_013`，維持停寫，由維護者核對程序與備份。

015 新增的 `notifications` 另存[分享、邀請與存取申請通知](board-sharing.md#收到邀請與通知)，與留言通知在鈴鐺中合併顯示。下列檢視者限制只適用於留言，仍可能收到與自己有關的分享通知。

## 人工驗收

1. 執行 `npm run dev:local`，使用不同瀏覽器設定檔登入 Owner、Editor、Viewer。準備兩張已啟用留言投影的共用白板。
2. Editor 停留在白板列表。Owner 到第一張白板留言，再到第二張留言。Editor 開啟小鈴鐺，應看到兩張白板，最新在前，Owner 不收到自己的通知。可按「只看此白板」。
3. Editor 點通知，應開啟對應白板、置中討論串並標為已讀。Editor 回覆後，Owner 應收到回覆。另開不參與討論的 Editor 應只收到新增留言。
4. Owner 標為已解決，再重新開啟。Editor 收到兩筆狀態事件，舊通知跟著顯示最新解決狀態，原已讀狀態不變。只有 Owner 能改解決狀態，訊息只能由原作者編輯、刪除。
5. 逐筆或全部已讀後重新整理、重新登入、切換分頁檢查。全部已讀跨白板生效。操作回應立即更新，其他分頁聚焦或前景每 15 秒重新查詢。
6. Viewer 不應收到留言通知或看到留言、回覆入口。撤銷 Editor 權限後重新開啟留言通知，白板名稱與摘要應消失。刪除留言或白板後應無法再透過舊通知開啟。登出後請求應回應 401。

## 整合方式

目前鈴鐺使用 `/api/notifications`。查詢留言可指定 `filter=comments`，以 `commentBefore` 接續留言頁面，分享通知則用 `before`。合併顯示每頁最多 20 筆。單筆已讀的 `read` 使用 `c` 或 `n` 加上對應 ID。`read=all` 會同時標記本人的可讀留言與分享通知。

舊版 `/api/comment-notifications` 仍支援純留言查詢，使用 `before`、`board`、`count` 及數字 ID。兩個入口都核對 Session 與 `account`，POST 另驗證 Origin。讀取與標記留言均重新檢查目前的白板編輯權限。

Yjs 寫入在白板鎖與既有留言投影交易內依實際異動建立通知，使用白板、訊息、journal 序號、事件類型和收件者去重。回覆和狀態事件依可驗證的 user_account_id 找參與者。歷史匿名或缺少帳號對應的留言不靠暱稱猜測身分。沒有啟用投影的舊白板不產生通知。沒有使用金流通知或更動 metadata outbox。
