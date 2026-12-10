import MappingTarget from "../shared/MappingTarget";
import { inferValueMode } from "../shared/parameterMapping";
import Checkbox from "../../../../components/ui/Checkbox";
import { Braces, Plus, Trash2 } from "lucide-react";
import type { HttpRow } from "./httpRequestTypes";
import { createRow } from "./httpRequestUtils";

export default function HttpRequestFields({
  title,
  values,
  onChange,
}: {
  title: string;
  values: HttpRow[];
  onChange: (rows: HttpRow[]) => void;
}) {
  const update = (id: string, patch: Partial<HttpRow>) =>
    onChange(values.map((row) => row.id === id ? { ...row, ...patch } : row));
  const addRow = () => onChange([...values, createRow()]);

  return <section className="editor-rows">
    <div className="section-title">{title}<span>{values.length}</span></div>
    <div className="kv-head"><span>啟用</span><span>Key</span><span>Value / Expression</span><span /></div>
    {values.map((row) => <div className="kv-row" key={row.id}>
      <Checkbox aria-label="啟用" checked={row.enabled} onChange={(event) => update(row.id, { enabled: event.target.checked })} />
      <MappingTarget label={`${title} Key`} kind="name" clearValue={()=>""} value={row.name} fromMapping={m=>String(m.value)} onChange={name=>update(row.id,{name})}><input aria-label="Key" value={row.name} onChange={(event) => update(row.id, { name: event.target.value })} /></MappingTarget>
      <MappingTarget<Pick<HttpRow,"value"|"valueMode"|"expression">> label={`${title} Value`} kind="httpValue" clearValue={()=>({value:"",valueMode:"fixed",expression:false})} value={{value:row.value,valueMode:row.valueMode,expression:row.expression}} fromMapping={m=>({value:String(m.value),valueMode:m.mode,expression:m.mode==="expression"})} onChange={patch=>update(row.id,patch)}>
      <div className="expression-input">
        <input aria-label="Value" className={inferValueMode(row.value,row.valueMode)==="expression" ? "expression-active" : ""} value={row.value} onChange={(event) => update(row.id, { value: event.target.value })} />
        <button type="button" className={inferValueMode(row.value,row.valueMode)==="expression" ? "mini active" : "mini"} aria-label="切換 Fixed / Expression" aria-pressed={inferValueMode(row.value,row.valueMode)==="expression"} title={`目前模式：${inferValueMode(row.value,row.valueMode)}`} onClick={() => {const expression=inferValueMode(row.value,row.valueMode)!=="expression";update(row.id,{expression,valueMode:expression?"expression":"fixed"});}}><Braces size={14} /></button>
      </div>
      </MappingTarget>
      <button className="mini muted" title="刪除" onClick={() => onChange(values.filter((item) => item.id !== row.id))}><Trash2 size={15} /></button>
    </div>)}
    <button className="add" onClick={addRow}><Plus size={15} /> 新增欄位</button>
  </section>;
}
