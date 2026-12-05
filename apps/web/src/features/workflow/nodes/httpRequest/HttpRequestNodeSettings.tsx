import { RotateCcw } from "lucide-react";
import type { Config } from "./httpRequestTypes";
import { defaults } from "./httpRequestUtils";

export default function HttpRequestNodeSettings({ config, update }: { config: Config; update: (patch: Partial<Config>) => void }) {
  return <>
    <h3>Node Settings</h3>
    <label>Timeout (ms)</label>
    <input type="number" min={1000} max={60000} value={config.timeout} onChange={(event) => update({ timeout: Number(event.target.value) })} />
    <p className="hint">設定由共用節點設定頁儲存；INPUT 和 OUTPUT 不會寫入節點設定。</p>
    <button className="add" onClick={() => update(defaults())}><RotateCcw size={15} /> 重設為 YouBike 預設</button>
  </>;
}
