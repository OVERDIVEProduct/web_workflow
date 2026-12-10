import { useState } from "react";
import MappingTarget from "../shared/MappingTarget";
import { inferValueMode, type ValueMode } from "../shared/parameterMapping";
import { Plus, Trash2 } from "lucide-react";
import Checkbox from "../../../../components/ui/Checkbox";
import { FieldValue } from "../shared/FieldValue";

type Config = Record<string, unknown>;
type FieldRow = { name: string; value: unknown; remove?: boolean; valueMode?: ValueMode };

const emptyField = (): FieldRow => ({ name: "", value: "" });

export default function SetSettings({
  config,
  onChange,
}: {
  config: Config;
  onChange: (p: Config) => void;
}) {
  const [rowEpoch, setRowEpoch] = useState(0);
  const fields: FieldRow[] = Array.isArray(config.fields)
    ? (config.fields as FieldRow[])
    : [];
  const setFields = (next: FieldRow[]) => onChange({ fields: next });
  const modify = (i: number, p: Partial<FieldRow>) =>
    setFields(fields.map((f, j) => (i === j ? { ...f, ...p } : f)));
  return (
    <>
      <div className="nce-section-head">
        <h3>Fields to Set</h3>
        <span>依序處理每個項目</span>
      </div>
      {fields.map((f, i) => (
        <div className="nce-rule" key={`${rowEpoch}:${i}`}>
          <div className="nce-row">
            <div className="nce-control nce-grow">
              <label>欄位名稱</label>
              <MappingTarget label="欄位名稱" kind="name" clearValue={()=>""} value={f.name} fromMapping={m=>String(m.value)} onChange={name=>modify(i,{name})}>
              <input
                aria-label="欄位名稱" placeholder="例如 total"
                value={f.name}
                onChange={(e) => modify(i, { name: e.target.value })}
              />
              </MappingTarget>
            </div>
            <div className="nce-control">
              <label>動作</label>
              <select
                value={f.remove ? "remove" : "set"}
                onChange={(e) =>
                  modify(i, { remove: e.target.value === "remove" })
                }
              >
                <option value="set">新增／覆寫</option>
                <option value="remove">刪除</option>
              </select>
            </div>
            <button
              className="nce-icon-button"
              aria-label="刪除此列"
              onClick={() => {setRowEpoch(v=>v+1);setFields(fields.filter((_, j) => i !== j));}}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {!f.remove && (
            <MappingTarget<Pick<FieldRow,"value"|"valueMode">> label="欄位值" kind="value" clearValue={()=>({value:"",valueMode:"fixed"})} value={{value:f.value,valueMode:f.valueMode}} fromMapping={m=>({value:m.value,valueMode:m.mode})} onChange={patch=>modify(i,patch)}>
              <div className="nce-condition-modes" role="group" aria-label="欄位值模式">
                <button type="button" aria-pressed={inferValueMode(f.value,f.valueMode)==="fixed"} onClick={()=>modify(i,{valueMode:"fixed"})}>Fixed</button>
                <button type="button" aria-pressed={inferValueMode(f.value,f.valueMode)==="expression"} onClick={()=>modify(i,{valueMode:"expression",value:typeof f.value==="string"?f.value:""})}>Expression</button>
              </div>
              <FieldValue label="欄位值" value={f.value} onChange={v=>modify(i,{value:v})} />
            </MappingTarget>
          )}
        </div>
      ))}
      <button
        className="nce-add"
        onClick={() => setFields([...fields, emptyField()])}
      >
        <Plus size={15} /> 新增欄位
      </button>
      <label className="nce-check">
        <Checkbox
          checked={config.keepOtherFields !== false}
          onChange={(e) => onChange({ keepOtherFields: e.target.checked })}
        />{" "}
        保留輸入資料的其他欄位
      </label>
    </>
  );
}
