# Windows Quick Tunnel 測試

這是第一階段的外部同步測試方式，不使用 Docker 反向代理，也不代表正式部署。

## 事前準備

請確認 Windows 已安裝並可在 PowerShell 執行：

```powershell
cloudflared --version
npm --version
```

## 啟動

在專案根目錄執行：

```powershell
.\scripts\start-quick-tunnel.ps1
```

前端固定使用 `localhost:5173`。如果該埠已被其他 Vite 程序佔用，啟動會直接失敗，請先關閉舊的 Vite 程序後再重試；不要讓 Vite 自動改用其他埠，否則 Tunnel 可能連到錯誤的前端程序。

腳本會依序啟動：

1. `y-websocket` 協作伺服器（localhost:1234）
2. WebSocket Quick Tunnel
3. API Quick Tunnel（API 必須先由另一個終端機啟動於 localhost:8787）
4. Vite 前端（localhost:5173）
5. 前端 Quick Tunnel

腳本會將每次產生的 WebSocket 與 API 網址寫入 `apps/web/.env.local`，並在終端機顯示外部前端網址。

## 測試

在另一台電腦開啟腳本顯示的：

```text
https://<本次產生的網址>.trycloudflare.com/workflows/demo
```

兩台電腦都進入相同的 workflow 後，測試新增、移動與刪除節點是否同步。

## 注意事項

- Quick Tunnel 網址每次重啟都可能改變。
- 必須保持 cloudflared、前端與協作伺服器程序運作。
- 目前協作資料只存在 WebSocket 伺服器記憶體，重啟後可能遺失。
- 目前沒有帳號驗證與房間權限，不要用於正式資料或敏感資料。
- 腳本會產生 `.tmp/quick-tunnel` 記錄檔及 `apps/web/.env.local`；這些檔案不應提交到 Git。
