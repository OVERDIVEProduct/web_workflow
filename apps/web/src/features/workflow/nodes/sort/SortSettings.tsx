import { useState } from "react";
import MappingTarget from "../shared/MappingTarget";
import { Plus, Trash2 } from "lucide-react";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

type Config = Record<string, unknown>;
type SortRow = { field: string; direction: string };

const emptySort = (): SortRow => ({ field: "", direction: "asc" });

export default function SortSettings({
  config,
  onChange,
}: {
  config: Config;
  onChange: (p: Config) => void;
}) {
  const { language } = usePreferences();
  const [rowEpoch, setRowEpoch] = useState(0);
  const fields: SortRow[] = Array.isArray(config.fields)
    ? (config.fields as SortRow[])
    : [
        {
          field: String(config.field || "value"),
          direction: String(config.direction || "asc"),
        },
      ];
  const setFields = (v: SortRow[]) => onChange({ fields: v });
  return (
    <>
      <div className="nce-section-head">
        <h3>{t(language, "workflowSortBy")}</h3>
        <span>{t(language, "workflowSortOrderHint")}</span>
      </div>
      {fields.map((f, i) => (
        <div className="nce-row nce-sort" key={`${rowEpoch}:${i}`}>
          <div className="nce-control nce-grow">
            <label>{t(language, "workflowSortFieldPath")}</label>
            <MappingTarget label={t(language, "workflowSortFieldPath")} kind="path" clearValue={()=>""} value={f.field} fromMapping={m => String(m.value)} onChange={field => setFields(fields.map((x,j) => i===j ? {...x,field}:x))}>
            <input
              aria-label={t(language, "workflowSortFieldPath")} placeholder={language === "zh-TW" ? "例如 price" : "e.g. price"}
              value={f.field}
              onChange={(e) =>
                setFields(
                  fields.map((x, j) =>
                    i === j ? { ...x, field: e.target.value } : x,
                  ),
                )
              }
            />
            </MappingTarget>
          </div>
          <div className="nce-control">
            <label>{t(language, "workflowSortDirection")}</label>
            <select
              value={f.direction}
              onChange={(e) =>
                setFields(
                  fields.map((x, j) =>
                    i === j ? { ...x, direction: e.target.value } : x,
                  ),
                )
              }
            >
              <option value="asc">{t(language, "workflowSortAscending")}</option>
              <option value="desc">{t(language, "workflowSortDescending")}</option>
            </select>
          </div>
          <button
            className="nce-icon-button"
            aria-label={language === "zh-TW" ? "刪除此排序欄位" : "Delete this sort field"}
            disabled={fields.length === 1}
            onClick={() => {setRowEpoch(v=>v+1);setFields(fields.filter((_, j) => i !== j));}}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <button
        className="nce-add"
        onClick={() => setFields([...fields, emptySort()])}
      >
        <Plus size={15} /> {t(language, "workflowSortAddField")}
      </button>
    </>
  );
}
