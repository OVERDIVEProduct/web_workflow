import Checkbox from "../../../../components/ui/Checkbox";
import { Braces, ChevronDown, ShieldCheck } from "lucide-react";
import HttpRequestFields from "./HttpRequestFields";
import type { Config, HttpMethod } from "./httpRequestTypes";

export default function HttpRequestParametersPanel({ config, update, embedded, onExpressionPreview }: {
  config: Config;
  update: (patch: Partial<Config>) => void;
  embedded: boolean;
  onExpressionPreview: () => void;
}) {
  return <>
    <label>Method</label>
    <select value={config.method} onChange={(event) => update({ method: event.target.value as HttpMethod, bodyEnabled: ["GET", "HEAD"].includes(event.target.value) ? false : config.bodyEnabled })}>
      {(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as HttpMethod[]).map((method) => <option key={method}>{method}</option>)}
    </select>
    <label>URL</label>
    <div className="field-with-icon"><input value={config.url} onChange={(event) => update({ url: event.target.value })} /><button title="Expression 預覽" onClick={onExpressionPreview}><Braces size={16} /></button></div>
    <label>Authentication</label>
    <select value="None" disabled><option>None（純前端測試版）</option></select>
    <HttpRequestFields title="Query Parameters" values={config.query} onChange={(query) => update({ query })} />
    <HttpRequestFields title="Headers" values={config.headers} onChange={(headers) => update({ headers })} />
    <label className="toggle-line"><span>Send Body</span><Checkbox checked={config.bodyEnabled} disabled={["GET", "HEAD"].includes(config.method)} onChange={(event) => update({ bodyEnabled: event.target.checked })} /></label>
    {config.bodyEnabled && <textarea className="body-editor" value={config.body} onChange={(event) => update({ body: event.target.value })} />}
    <div className="option-head"><b>Options</b><ChevronDown size={16} /></div>
    <p className="option-label">Timeout: {config.timeout / 1000}s · No automatic redirects · JSON auto-detect</p>
    <div className="note"><ShieldCheck size={16} /> {embedded ? "Execute Step 由 Node.js 後端執行；後端會檢查允許的 API 網域。" : "純 React 單節點測試：API 必須允許 CORS。網域限制僅在 UI，非伺服器資安防護。"}</div>
  </>;
}
