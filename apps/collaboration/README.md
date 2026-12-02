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

Windows 開發模式的協作資料主要存在 WebSocket 伺服器記憶體中。使用 [Docker Compose](../../infra/README.md) 時，Yjs 協作文件會寫入 LevelDB 資料卷，可隨 MySQL 資料一起備份。此服務尚未提供正式的房間權限與驗證。
