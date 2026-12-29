import { useState } from "react";
import MappingTarget from "../shared/MappingTarget";
import { inferValueMode, type ValueMode } from "../shared/parameterMapping";
import { Plus, Trash2 } from "lucide-react";
import Checkbox from "../../../../components/ui/Checkbox";
import { FieldValue } from "../shared/FieldValue";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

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
  const { language } = usePreferences();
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
        <h3>{t(language, "workflowSetFieldsToSet")}</h3>
        <span>{t(language, "workflowSetOrderHint")}</span>
      </div>
      {fields.map((f, i) => (
        <div className="nce-rule" key={`${rowEpoch}:${i}`}>
          <div className="nce-row">
            <div className="nce-control nce-grow">
              <label>{t(language, "workflowSetFieldName")}</label>
              <MappingTarget label={t(language, "workflowSetFieldName")} kind="name" clearValue={()=>""} value={f.name} fromMapping={m=>String(m.value)} onChange={name=>modify(i,{name})}>
              <input
                aria-label={t(language, "workflowSetFieldName")} placeholder={language === "zh-TW" ? "例如 total" : "e.g. total"}
                value={f.name}
                onChange={(e) => modify(i, { name: e.target.value })}
              />
              </MappingTarget>
            </div>
            <div className="nce-control">
              <label>{t(language, "workflowSetAction")}</label>
              <select
                value={f.remove ? "remove" : "set"}
                onChange={(e) =>
                  modify(i, { remove: e.target.value === "remove" })
                }
              >
                <option value="set">{t(language, "workflowSetOrOverwrite")}</option>
                <option value="remove">{t(language, "workflowSetDelete")}</option>
              </select>
            </div>
            <button
              className="nce-icon-button"
              aria-label={t(language, "workflowSetDeleteRow")}
              onClick={() => {setRowEpoch(v=>v+1);setFields(fields.filter((_, j) => i !== j));}}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {!f.remove && (
            <MappingTarget<Pick<FieldRow,"value"|"valueMode">> label={t(language, "workflowSetFieldValue")} kind="value" clearValue={()=>({value:"",valueMode:"fixed"})} value={{value:f.value,valueMode:f.valueMode}} fromMapping={m=>({value:m.value,valueMode:m.mode})} onChange={patch=>modify(i,patch)}>
              <div className="nce-condition-modes" role="group" aria-label={t(language, "workflowSetValueMode")}>
                <button type="button" aria-pressed={inferValueMode(f.value,f.valueMode)==="fixed"} onClick={()=>modify(i,{valueMode:"fixed"})}>{t(language, "workflowFixed")}</button>
                <button type="button" aria-pressed={inferValueMode(f.value,f.valueMode)==="expression"} onClick={()=>modify(i,{valueMode:"expression",value:typeof f.value==="string"?f.value:""})}>{t(language, "workflowExpression")}</button>
              </div>
              <FieldValue label={t(language, "workflowSetFieldValue")} value={f.value} onChange={v=>modify(i,{value:v})} />
            </MappingTarget>
          )}
        </div>
      ))}
      <button
        className="nce-add"
        onClick={() => setFields([...fields, emptyField()])}
      >
        <Plus size={15} /> {t(language, "workflowAddField")}
      </button>
      <label className="nce-check">
        <Checkbox
          checked={config.keepOtherFields !== false}
          onChange={(e) => onChange({ keepOtherFields: e.target.checked })}
        />{" "}
        {t(language, "workflowSetKeepOther")}
      </label>
    </>
  );
}
