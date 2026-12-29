import { previewExpression } from "../../../../../../../packages/shared/src/expression.js";
import { ConditionFieldMapping } from "../shared/conditionFieldMapping";
import { inferValueMode } from "../shared/parameterMapping";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Braces, CheckCircle2, Globe2, Play, X } from "lucide-react";
import HttpRequestInputPanel from "./HttpRequestInputPanel";
import HttpRequestNodeSettings from "./HttpRequestNodeSettings";
import HttpRequestParametersPanel from "./HttpRequestParametersPanel";
import HttpRequestResultPanel from "./HttpRequestResultPanel";
import type { Config, InputTab } from "./httpRequestTypes";
import { defaults, evaluate, loadConfig, parseJson, storeKeyFor } from "./httpRequestUtils";
import { useHttpRequestExecution } from "./useHttpRequestExecution";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

export type { Config } from "./httpRequestTypes";
export { defaults };

export default function HttpRequestEditor({ workflowId, nodeId, onClose, initialConfig, onConfigChange, embedded = false, activeTab = "Parameters" }: {
  workflowId: string;
  nodeId: string;
  onClose: () => void;
  initialConfig?: Record<string, unknown>;
  onConfigChange?: (config: Config) => void;
  embedded?: boolean;
  activeTab?: "Parameters" | "Settings";
}) {
  const { language } = usePreferences();
  const mapping = useContext(ConditionFieldMapping);
  const storeKey = storeKeyFor(workflowId, nodeId);
  const [config, setConfig] = useState<Config>(() => initialConfig ? { ...defaults(), ...initialConfig, auth: "None" } as Config : loadConfig(storeKey));
  const [input, setInput] = useState("");
  const [tab, setTab] = useState<"Parameters" | "Settings">("Parameters");
  const [inputTab, setInputTab] = useState<InputTab>("JSON");
  const [saved, setSaved] = useState(() => t(language, "workflowSaved"));
  const [preview, setPreview] = useState(false);
  const [expression, setExpression] = useState("{{ $json.district }}");
  const [previewFixed,setPreviewFixed] = useState(false);
  const [closeDialog, setCloseDialog] = useState(false);
  const [pageReset, setPageReset] = useState(0);
  const onConfigChangeRef = useRef(onConfigChange);
  onConfigChangeRef.current = onConfigChange;
  const parsed = useMemo(() => parseJson(input), [input]);
  const { result, status, error, run, cancel } = useHttpRequestExecution(config, parsed, () => setPageReset((value) => value + 1));
  const previewValue = useMemo(() => {
    if (previewFixed) return expression;
    if (embedded) {
      const actual = mapping?.previewContext?.items;
      const result = Array.isArray(actual) && actual.length ? previewExpression(expression, actual[0], mapping?.previewContext) : { available: false };
      return result.available ? (typeof result.value === "string" ? result.value : JSON.stringify(result.value) ?? "undefined") : (language === "zh-TW" ? "目前沒有有效的實際 INPUT 或來源關聯，請先執行到此節點。" : "No valid actual INPUT or source mapping is available. Run to this node first.");
    }
    try { return parsed.error ? parsed.error : evaluate(expression, parsed.value); }
    catch (cause) { return cause instanceof Error ? cause.message : (language === "zh-TW" ? "無法解析" : "Could not parse"); }
  }, [parsed, expression, embedded, mapping, previewFixed, language]);
  const context = parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value) ? parsed.value as Record<string, unknown> : {};

  const update = (patch: Partial<Config>) => setConfig((current) => ({ ...current, ...patch }));
  // Only reset forces fixed modes. Older saved expressions can omit their mode.
  const resetYouBike = () => setConfig({ ...defaults(), urlMode: "fixed", bodyMode: "fixed" });
  useEffect(() => { if (embedded) onConfigChangeRef.current?.(config); }, [config, embedded]);
  useEffect(() => {
    if (embedded) return;
    setSaved(t(language, "workflowSaving"));
    const timer = setTimeout(() => {
      try { localStorage.setItem(storeKey, JSON.stringify(config)); setSaved(t(language, "workflowSaved")); }
      catch { setSaved(t(language, "workflowSaveFailed")); }
    }, 500);
    return () => clearTimeout(timer);
  }, [config, storeKey, embedded, language]);
  const close = () => {
    if (status === "running") { setCloseDialog(true); return; }
    onClose();
  };

  return <div className={embedded ? "http-request-editor ns-http-embedded" : "http-request-editor"}>
    <div className="app">
      <header className="topbar"><div className="brand"><span className="brandmark">◉</span><b>SyncBoard Pro</b><span className="separator">/</span><Globe2 size={18} color="#6159dc" /><span>HTTP Request</span></div>
        <div className="toolbar"><span className="saved"><CheckCircle2 size={15} />{saved}</span><button className="icon-button" title={t(language, "workflowBackToCanvas")} onClick={close}>{t(language, "workflowBackToCanvas")}</button></div>
      </header>
      <div className="panels">
        <HttpRequestInputPanel input={input} setInput={setInput} inputTab={inputTab} setInputTab={setInputTab} parsed={parsed} context={context} setExpression={setExpression} setPreview={setPreview} resetPage={() => setPageReset((value) => value + 1)} />
        <section className="center-panel">
          <div className="panel-heading middle"><div className="tabs">{(["Parameters", "Settings"] as const).map((item) => <button key={item} className={tab === item ? "chosen" : ""} onClick={() => setTab(item)}>{t(language, item === "Parameters" ? "workflowParameters" : "workflowSettings")}</button>)}</div>
            <div><button className="execute" disabled={status === "running"} onClick={run}><Play size={14} fill="white" /> {t(language, "workflowExecuteStep")}</button>{status === "running" && <button className="cancel" onClick={cancel}>{t(language, "workflowCancel")}</button>}</div>
          </div>
          <div className="config-scroll">{(embedded ? activeTab : tab) === "Parameters" ? <HttpRequestParametersPanel config={config} update={update} embedded={embedded} onExpressionPreview={() => {setExpression(config.url);setPreviewFixed(inferValueMode(config.url,config.urlMode)==="fixed");setPreview(true);}} /> : <HttpRequestNodeSettings config={config} update={update} onReset={resetYouBike} />}</div>
        </section>
        <HttpRequestResultPanel result={result} status={status} error={error} context={context} resetToken={pageReset} />
      </div>
      {preview && <div className="modal-mask"><div className="modal"><button className="modal-x" aria-label={t(language, "workflowCancel")} onClick={() => setPreview(false)}><X /></button><h3><Braces size={18} /> {t(language, "workflowExpressionPreviewTitle")}</h3><p>{t(language, embedded ? "workflowPreviewActualInput" : "workflowPreviewTestInput")}</p><label>{t(language, "workflowExpression")}</label><input value={expression} onChange={(event) => {setExpression(event.target.value);setPreviewFixed(false);}} /><label>{t(language, "workflowResultLabel")}</label><pre className="preview-result">{previewValue}</pre><button className="execute" onClick={() => setPreview(false)}>{t(language, "workflowDone")}</button></div></div>}
      {closeDialog && <div className="modal-mask"><div className="modal"><h3><AlertTriangle /> {t(language, "workflowCallingApi")}</h3><p>{t(language, "workflowCancelWaitNotice")}</p><div className="modal-buttons"><button onClick={() => setCloseDialog(false)}>{t(language, "workflowContinueTest")}</button><button className="execute" onClick={() => { cancel(); setCloseDialog(false); onClose(); }}>{t(language, "workflowCancelAndClose")}</button></div></div></div>}
    </div>
  </div>;
}
