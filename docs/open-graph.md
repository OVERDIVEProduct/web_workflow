# Open Graph 分享預覽文案

由 `npm run og:generate` 依既有 translations 與路由設定產生，請勿手動修改文案。

- `?lang=en` 使用英文；`?lang=zh-TW`、未指定或無效值使用繁體中文。第一個 lang 參數決定語言。
- 分享預覽語言由網址決定，不讀取 localStorage、會員設定或瀏覽器語言。
- 團隊、專案、白板與訂單使用一般頁名；不包含私人名稱、內容或網址中的權杖。
- 已加入 og:title、og:description、og:type、og:site_name、og:locale、og:locale:alternate 與 og:image，並同步一般 description。圖片附 PNG 類型、1200 × 630 尺寸及中英文替代文字。
- 圖片網址使用既有 browser-security.settings.json 的正式網域：https://overdrive.dpdns.org。
- 公開體驗白板使用預設範例的靜態預覽圖，可用 `npm run og:demo:generate` 重新產生；不包含訪客本機修改。
- 依使用者確認，正式白板及本機草稿本次使用品牌封面備援；私人預覽另做主動分享功能，不在本次發布私人圖片。
- Vite 開發／preview 及專案 Docker／Nginx 部署均直接回傳含文案的 HTML；SPA 換頁同步更新。
- 修改翻譯或路由後執行 `npm run og:generate` 與 `npm run og:check`，重新建置並部署後生效。
- [Open Graph 官方規格](https://ogp.me/)；各平台實際預覽與快取由平台決定。

| 路徑 | 中文標題／說明 | 英文標題／說明 | 封面圖片 |
| --- | --- | --- | --- |
| / | **OVERDRIVE｜團隊協作白板與視覺化工作流**<br>透過協作白板與視覺化工作流程，讓團隊一起整理想法、連接節點，推進每個下一步。 | **OVERDRIVE｜Collaborative Whiteboards & Visual Workflows**<br>Bring ideas together, connect workflow nodes, and move work forward with your team. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /contact | **聯絡我們｜OVERDRIVE**<br>了解 OVERDRIVE 專案，透過 GitHub 回報問題或提出功能建議。 | **Contact Us｜OVERDRIVE**<br>Explore the OVERDRIVE project, report issues, or suggest features on GitHub. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /register | **註冊｜OVERDRIVE**<br>建立帳號，開始使用協作白板與視覺化工作流程。 | **Sign Up｜OVERDRIVE**<br>Create an account to get started with collaborative whiteboards and visual workflows. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /login | **登入｜OVERDRIVE**<br>登入 OVERDRIVE，繼續管理白板、參與團隊協作與建立工作流程。 | **Sign In｜OVERDRIVE**<br>Sign in to manage your boards, collaborate with your team, and build workflows. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /forgot-password | **忘記密碼｜OVERDRIVE**<br>申請密碼重設連結，重新取得帳號存取權。 | **Forgot Password｜OVERDRIVE**<br>Request a password reset link to regain access to your account. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /reset-password | **重設密碼｜OVERDRIVE**<br>設定新密碼，重新登入 OVERDRIVE。 | **Reset Password｜OVERDRIVE**<br>Set a new password to sign back in to OVERDRIVE. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /dashboard | **總覽｜OVERDRIVE**<br>查看工作區概況，快速返回白板與團隊協作。 | **Overview｜OVERDRIVE**<br>View your workspace overview and get back to your boards and team collaboration. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /teams | **團隊｜OVERDRIVE**<br>管理團隊、瀏覽專案，與成員一起推進工作。 | **Teams｜OVERDRIVE**<br>Manage teams, browse projects, and move work forward together. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /teams/:teamId/projects | **團隊專案｜OVERDRIVE**<br>瀏覽團隊專案，整理協作內容與相關白板。 | **Team Projects｜OVERDRIVE**<br>Browse team projects and organize collaborative work and boards. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /teams/:teamId/members | **團隊成員｜OVERDRIVE**<br>查看團隊成員，管理成員邀請與角色權限。 | **Team Members｜OVERDRIVE**<br>View team members and manage invitations and roles. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /projects/:projectId/boards | **專案白板｜OVERDRIVE**<br>集中瀏覽專案白板，整理想法與工作流程。 | **Project Boards｜OVERDRIVE**<br>Browse project boards to organize ideas and workflows in one place. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /projects/:projectId/members | **專案成員｜OVERDRIVE**<br>查看專案成員，管理專案協作權限。 | **Project Members｜OVERDRIVE**<br>View project members and manage access to project collaboration. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /projects/:projectId/edit | **編輯專案｜OVERDRIVE**<br>更新專案名稱、說明及相關設定。 | **Edit Project｜OVERDRIVE**<br>Update the project name, description, and settings. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /workflows | **白板｜OVERDRIVE**<br>瀏覽與管理白板，繼續整理想法、協作與建立工作流程。 | **Boards｜OVERDRIVE**<br>Browse and manage boards to organize ideas, collaborate, and build workflows. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /workflows/:id | **協作白板｜OVERDRIVE**<br>在白板上整理想法、與成員討論，並建立視覺化工作流程。 | **Collaborative Whiteboard｜OVERDRIVE**<br>Organize ideas, discuss them with collaborators, and build visual workflows on a shared board. | `openGraph-zh-TW.png`／`openGraph-en.png`（品牌備援） |
| /demo | **體驗白板｜OVERDRIVE**<br>體驗白板編輯與視覺化工作流程，探索 OVERDRIVE 的協作方式。 | **Demo Board｜OVERDRIVE**<br>Try whiteboard editing and visual workflows to explore collaboration in OVERDRIVE. | `demo-board.png`（公開範例預覽） |
| /demo/drafts/:draftId | **本機草稿｜OVERDRIVE**<br>在目前瀏覽器中繼續編輯與儲存白板草稿。 | **Local Draft｜OVERDRIVE**<br>Continue editing and saving your board draft in this browser. | `openGraph-zh-TW.png`／`openGraph-en.png`（品牌備援） |
| /demo/:roomId | **多人協作房間｜OVERDRIVE**<br>透過房間連結一起查看白板，依權限參與即時協作。 | **Shared Room｜OVERDRIVE**<br>Open a shared board through a room link and collaborate in real time with the access provided. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /settings | **設定｜OVERDRIVE**<br>調整語言、外觀與工作區偏好設定。 | **Settings｜OVERDRIVE**<br>Customize your language, appearance, and workspace preferences. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /profile | **個人資料｜OVERDRIVE**<br>查看與管理你的個人資料及帳號設定。 | **Profile｜OVERDRIVE**<br>View and manage your profile and account settings. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /orders | **訂單｜OVERDRIVE**<br>查看範本購買紀錄、付款進度與解鎖狀態。 | **Orders｜OVERDRIVE**<br>View template purchases, payment progress, and unlock status. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /orders/:id | **訂單明細｜OVERDRIVE**<br>查看訂單資訊，確認付款與範本開通狀態。 | **Order Details｜OVERDRIVE**<br>View order information and check payment and template access status. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| /payment-test | **付款｜OVERDRIVE**<br>進行付款，並查看相關訂單資訊。 | **Payment｜OVERDRIVE**<br>Proceed with payment and review the related order information. | `openGraph-zh-TW.png`／`openGraph-en.png` |
| 其他路徑／404 | **找不到頁面｜OVERDRIVE**<br>找不到此頁面，請返回 OVERDRIVE 繼續瀏覽。 | **Page Not Found｜OVERDRIVE**<br>This page could not be found. Return to OVERDRIVE to continue browsing. | `openGraph-zh-TW.png`／`openGraph-en.png` |
