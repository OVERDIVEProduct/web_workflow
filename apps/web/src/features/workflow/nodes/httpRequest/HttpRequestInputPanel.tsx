import type { Dispatch, SetStateAction } from "react";
import type { InputTab } from "./httpRequestTypes";
import { valueText } from "./httpRequestUtils";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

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
  const { language } = usePreferences();
  return <aside className="input-panel">
    <div className="panel-heading"><b>{t(language, "executionInput")}</b><div className="tabs">
      {(["JSON", "Schema"] as InputTab[]).map((tab) => <button key={tab} className={inputTab === tab ? "chosen" : ""} onClick={() => setInputTab(tab)}>{tab === "Schema" ? t(language, "dataSchema") : tab}</button>)}
    </div></div>
    <div className="input-content">
      {inputTab === "JSON" ? <>
        <div className="hint">{t(language, "workflowHttpTestDataHint")}</div>
        <textarea className="json-editor" value={input} onChange={(event) => { setInput(event.target.value); resetPage(); }} spellCheck={false} />
        <div className={"json-valid " + (parsed.error ? "invalid" : "")}><span>{parsed.error ? `⚠ ${t(language, "jsonInvalid")}` : `✓ ${t(language, "jsonValid")}`}</span><span>{new Blob([input]).size} bytes</span></div>
        {parsed.error && <p className="error-text">{parsed.error}</p>}
      </> : <div className="schema-list">{Object.entries(context).map(([key, value]) => <div className="schema-row" key={key}><b>{key}</b><span>{typeof value}</span><small>{valueText(value)}</small></div>)}</div>}
      <div className="mapping"><div className="section-title">{t(language, "workflowExpressionFieldReference")}</div>
        {Object.entries(context).map(([key, value]) => <button key={key} onClick={() => { setExpression(`{{ $json.${key} }}`); setPreview(true); }}><span>⠿ {key}</span><span>{typeof value}</span><b>{valueText(value)}</b></button>)}
        <p>{t(language, "workflowExpressionPreviewHelp")}</p>
      </div>
    </div>
  </aside>;
}
