import { DemoPrivateFields, useDemoInputs } from "../../demo/DemoPrivateFields";
import MappingTarget from "../shared/MappingTarget";
import { inferValueMode } from "../shared/parameterMapping";
import Checkbox from "../../../../components/ui/Checkbox";
import { Braces, ChevronDown, ShieldCheck } from "lucide-react";
import HttpRequestFields from "./HttpRequestFields";
import type { Config, HttpMethod } from "./httpRequestTypes";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

export default function HttpRequestParametersPanel({ config, update, embedded, onExpressionPreview }: {
  config: Config;
  update: (patch: Partial<Config>) => void;
  embedded: boolean;
  onExpressionPreview: () => void;
}) {
  const { language } = usePreferences();
  const demo = useDemoInputs();
  return <>
    <label>{t(language, "workflowHttpMethod")}</label>
    <select value={config.method} onChange={(event) => update({ method: event.target.value as HttpMethod, bodyEnabled: ["GET", "HEAD"].includes(event.target.value) ? false : config.bodyEnabled })}>
      {((demo ? ["GET"] : ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) as HttpMethod[]).map((method) => <option key={method}>{method}</option>)}
      {demo && config.method !== "GET" && <option disabled>{config.method}</option>}
    </select>
    <label>{t(language, "workflowUrl")}</label>
    <MappingTarget<Pick<Config,"url"|"urlMode">> label={t(language, "workflowUrl")} kind="url" clearValue={()=>({url:"",urlMode:"fixed"})} value={{url:config.url,urlMode:config.urlMode}} fromMapping={m=>({url:String(m.value),urlMode:m.mode})} onChange={update}>
      <div className="field-with-icon"><input aria-label={t(language, "workflowUrl")} value={config.url} onChange={(event) => update({ url: event.target.value })} /><button title={t(language, "workflowExpressionPreview")} aria-label={t(language, "workflowExpressionPreview")} onClick={onExpressionPreview}><Braces size={16} /></button></div>
      <div className="nce-condition-modes" role="group" aria-label={t(language, "workflowUrlMode")}><button type="button" aria-pressed={inferValueMode(config.url,config.urlMode)==="fixed"} onClick={()=>update({urlMode:"fixed"})}>{t(language, "workflowFixed")}</button><button type="button" aria-pressed={inferValueMode(config.url,config.urlMode)==="expression"} onClick={()=>update({urlMode:"expression"})}>{t(language, "workflowExpression")}</button></div>
    </MappingTarget>
    <label>{t(language, "workflowAuthentication")}</label>
    {demo ? <DemoPrivateFields kind="http" url={inferValueMode(config.url, config.urlMode) === "fixed" ? config.url : undefined} />
      : <select value="None" disabled><option>{t(language, "workflowNone")}（{language === "zh-TW" ? "純前端測試版" : "browser test only"}）</option></select>}
    <HttpRequestFields title={t(language, "workflowQueryParameters")} values={config.query} onChange={(query) => update({ query })} />
    <HttpRequestFields title={t(language, "workflowHeaders")} values={config.headers} onChange={(headers) => update({ headers })} />
    <label className="toggle-line"><span>{t(language, "workflowSendBody")}</span><Checkbox checked={config.bodyEnabled} disabled={["GET", "HEAD"].includes(config.method)} onChange={(event) => update({ bodyEnabled: event.target.checked })} /></label>
    {config.bodyEnabled && !["GET", "HEAD"].includes(config.method) && <MappingTarget<Pick<Config,"body"|"bodyMode">> label={t(language, "workflowBody")} kind="body" clearValue={()=>({body:"",bodyMode:"fixed"})} value={{body:config.body,bodyMode:config.bodyMode}} fromMapping={m=>({body:String(m.value),bodyMode:m.mode})} onChange={update}>
      <textarea aria-label={t(language, "workflowBody")} className="body-editor" value={config.body} onChange={(event) => update({ body: event.target.value })} />
      <div className="nce-condition-modes" role="group" aria-label={t(language, "workflowBodyMode")}><button type="button" aria-pressed={inferValueMode(config.body,config.bodyMode)==="fixed"} onClick={()=>update({bodyMode:"fixed"})}>{t(language, "workflowFixed")}</button><button type="button" aria-pressed={inferValueMode(config.body,config.bodyMode)==="expression"} onClick={()=>update({bodyMode:"expression"})}>{t(language, "workflowExpression")}</button></div>
    </MappingTarget>}
    <div className="option-head"><b>{t(language, "workflowHttpOptions")}</b><ChevronDown size={16} /></div>
    <p className="option-label">{t(language, "workflowHttpTimeoutNote", { seconds: config.timeout / 1000 })}</p>
    <div className="note"><ShieldCheck size={16} /> {t(language, embedded ? "workflowHttpServerNote" : "workflowHttpBrowserNote")}</div>
  </>;
}
