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
      <input aria-label="Key" value={row.name} onChange={(event) => update(row.id, { name: event.target.value })} />
      <div className="expression-input">
        <input aria-label="Value" className={row.expression ? "expression-active" : ""} value={row.value} onChange={(event) => update(row.id, { value: event.target.value })} />
        <button className={row.expression ? "mini active" : "mini"} title="切換 Expression 提示" onClick={() => update(row.id, { expression: !row.expression })}><Braces size={14} /></button>
      </div>
      <button className="mini muted" title="刪除" onClick={() => onChange(values.filter((item) => item.id !== row.id))}><Trash2 size={15} /></button>
    </div>)}
    <button className="add" onClick={addRow}><Plus size={15} /> 新增欄位</button>
  </section>;
}
