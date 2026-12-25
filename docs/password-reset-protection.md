# 密碼重設防濫用 / Password reset protection

修訂 016，Migration `v42.s14.password-reset-protection.v1`，015 → 016；亦接續所有已登記來源。新增獨立配額表、token 表兩個可空欄位。帳號、session、登入、Seed 與現有 token 格式保持相容。沒有資料回填、改名、刪欄或外鍵變更；既有 token 的雜湊、NULL、期限、使用狀態完整保留，不新增長度、精度、唯一或級聯限制。新增欄位的 NULL 表示歷史寄送結果未知。

## 配額及設定

API 啟動環境需提供至少 32 bytes 的隨機 `PASSWORD_RESET_RATE_SECRET`；各實例共用且重啟不變，不提交真實值。缺少金鑰或 SMTP 設定時，所有帳號一律收到通用 503。Email 依既有 trim/lowercase 正規化，配額只保存帶 scope 的 HMAC-SHA256，沒有明文 Email／IP／token；配額不設帳號外鍵，以便不存在的 Email 也能計次。IP 沿用可信 ingress 解析。

| 環境設定 | 預設 |
|---|---|
| PASSWORD_RESET_REQUEST_WINDOW_MS | 900000 |
| PASSWORD_RESET_EMAIL_REQUEST_LIMIT | 10 |
| PASSWORD_RESET_IP_REQUEST_LIMIT | 60 |
| PASSWORD_RESET_MAIL_WINDOW_MS | 3600000 |
| PASSWORD_RESET_EMAIL_MAIL_LIMIT | 3 |
| PASSWORD_RESET_IP_MAIL_LIMIT | 20 |
| PASSWORD_RESET_COOLDOWN_MS | 60000 |
| PASSWORD_RESET_MAX_ENTRIES | 50000 |

使用自首次請求／寄送視窗初始化起算的固定時窗，非滑動時窗；設定以同一部署版本同步到所有實例。金鑰輪替會改變識別，故不得在視窗中直接更換：先暫停重設服務，等待最大請求／寄送／冷卻時窗經過，再一致輪替重啟。舊 token 仍有效。前端通用 60 秒等待屬操作提示，真正額度與冷卻由後端執行。

## 交易與寄送

短期資料庫具名鎖（資料庫名 + `:password-reset`，等待最多 2 秒）協調所有 API 實例，確保容量上限與配額原子預留。交易內先處理 IP，再 Email，再鎖帳號，最後建立 token；完成重設先找 owner，再依帳號 → token 順序鎖定。此實作刻意序列化配額預留，流量很大時需評估鎖等待與分片，不能直接移除協調。

IP 超額在查帳號前回傳 429 與 Retry-After。帳號不存在、Email 額度耗盡、冷卻及正常受理一律 202 `{ok:true}`，不提供帳號專屬重試資訊。SMTP 在回應送出、交易提交後執行，不持有交易或具名鎖；寄信成敗不改變已送出的回應。資料庫不可用一律通用 503，日誌只記固定事件與狀態。

每次寄送先消耗帳號／IP 寄送額度；失敗不退回。狀態：pending → sending → accepted／failed／unknown。SMTP DATA 前確定失敗只撤銷該筆 token；提交郵件後失敗／逾時保守記 unknown，保留有效連結。DATA 被接受即算 accepted，QUIT 失敗不能撤銷連結。每段 SMTP 操作有 15 秒逾時。

程序中斷後不重建明文 token、不自動補寄；下次申請將超過兩分鐘的 pending／sending 標示 unknown。冷卻照常到期，之後使用者可在剩餘配額內另行申請。具名鎖由連線釋放，未提交交易回滾；已提交額度不退還。

新舊 token 各自 15 分鐘、單次有效，不因再申請而撤銷。升級前 token 也納入最近建立時間的冷卻判斷。重設成功在同一交易更新密碼、標記使用、刪除其他 token 及 session；晚到的寄送狀態更新不會恢復已撤銷連結。

## 清理及容量

每次申請依序以獨立 autocommit 清理最多 1000 筆中斷寄送／已過期超過一天的 token，再於配額交易刪除最多 1000 筆全部時窗皆到期的配額。不清除有效 token、不逐出仍有效的配額；沒有申請時不主動清理。token 清理沿用現有表，可能掃描歷史資料，部署前應觀察規模與查詢時間。配額 expiry 索引支援到期清理；複合主鍵支援識別查詢。達到 50000 筆時拒絕新增識別，不放寬既有額度；對已存在 IP 下的新 Email 使用通用 202，不揭露容量分支。

## 組員升級及復原

依資料庫操作手冊，先 `npm run db:status:local`，本人核對主機、埠、庫名與 UUID，停寫，執行 `npm run db:update`。必須先完成專案外備份、獨立還原演練及本人再次確認，完成後複查並重啟。開發過程不對使用者資料庫執行更新。

DDL 可能隱含提交。016 部分完成但 Ledger 尚未更新時拒絕自動續作，維持停寫、保留備份與現況，交維護者審查；不改版本、不刪表、不重播 SQL。復原以已演練的升級前備份還原到另一隔離實例、核對舊 token 與其他資料，再由維護者決定切回。已有新寫入時先保存並比對，不能覆寫原庫或回退到無限流的舊 API。完整套用後重跑升級為唯讀無異動。

## 驗收

`npm run db:generate`、`npm run db:check`、`npm run check`、`npm run test:db:migration`、`npm run test:db:migration:mysql`、`npm run test:password-reset`、`npm run test:password-reset:mysql` 及 `node apps/web/test/browser/forgot-password.browser.mjs`。測試只建立隨機埠的獨立 MySQL 8.4，不讀取個人 .env，不連既有資料庫；SMTP 由測試替身控制結果。

本次實測：初始化產生／一致性檢查、TypeScript、相關單元／HTTP／SMTP 30 項、既有來源升級與備份還原 7 項，以及中英文 390／1440px 瀏覽器驗收通過。重設專用 MySQL 測試涵蓋舊連結、並行、多實例、配額、失敗回滾、狀態復原、重設競態、HTTP 回應、016 部分中斷拒絕及全新契約。npm 入口因本機 NVM 信任設定被擋，實際以對應專案 Node 腳本／TypeScript CLI 執行，未變更該信任設定。未驗證真實 SMTP 供應商投遞、正式部署與高流量負載；未連線或升級個人／共用資料庫。
