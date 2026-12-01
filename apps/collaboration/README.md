# Collaboration

本 workspace 提供 Yjs WebSocket 協作伺服器，預設監聽 `localhost:1234`。

建議從專案根目錄使用統一啟動腳本：

```powershell
npm run dev:local
```

若只需要單獨啟動協作伺服器：

```powershell
npm run dev:collab
```

目前資料主要存在 WebSocket 伺服器記憶體中；伺服器重啟後，未透過 API 儲存的即時協作內容可能遺失。此服務尚未提供正式的房間權限與驗證。
