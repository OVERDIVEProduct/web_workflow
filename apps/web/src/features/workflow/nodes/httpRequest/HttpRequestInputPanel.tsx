import type { Dispatch, SetStateAction } from "react";
import type { InputTab } from "./httpRequestTypes";
import { valueText } from "./httpRequestUtils";

export default function HttpRequestInputPanel({ input, setInput, inputTab, setInputTab, parsed, context, setExpression, setPreview, resetPage }: {
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  inputTab: InputTab;
  setInputTab: Dispatch<SetStateAction<InputTab>>;
  parsed: { value: unknown; error: string };
  context: Record<string, unknown>;
  setExpression: Dispatch<SetStateAction<string>>;
  setPreview: Dispatch<SetStateAction<boolean>>;
  resetPage: () => void;
}) {
  return <aside className="input-panel">
    <div className="panel-heading"><b>INPUT</b><div className="tabs">
      {(["JSON", "Schema"] as InputTab[]).map((tab) => <button key={tab} className={inputTab === tab ? "chosen" : ""} onClick={() => setInputTab(tab)}>{tab}</button>)}
    </div></div>
    <div className="input-content">
      {inputTab === "JSON" ? <>
        <div className="hint">測試資料（僅用於 Expression 或下方本機篩選）</div>
        <textarea className="json-editor" value={input} onChange={(event) => { setInput(event.target.value); resetPage(); }} spellCheck={false} />
        <div className={"json-valid " + (parsed.error ? "invalid" : "")}><span>{parsed.error ? "⚠ Invalid JSON" : "✓ Valid JSON"}</span><span>{new Blob([input]).size} bytes</span></div>
        {parsed.error && <p className="error-text">{parsed.error}</p>}
      </> : <div className="schema-list">{Object.entries(context).map(([key, value]) => <div className="schema-row" key={key}><b>{key}</b><span>{typeof value}</span><small>{valueText(value)}</small></div>)}</div>}
      <div className="mapping"><div className="section-title">Expression 欄位引用</div>
        {Object.entries(context).map(([key, value]) => <button key={key} onClick={() => { setExpression(`{{ $json.${key} }}`); setPreview(true); }}><span>⠿ {key}</span><span>{typeof value}</span><b>{valueText(value)}</b></button>)}
        <p>按欄位即可預覽 Expression，完整 n8n JavaScript 與拖曳尚未實作。</p>
      </div>
    </div>
  </aside>;
}
