import { Plus, Trash2 } from "lucide-react";
import Checkbox from "../../../../components/ui/Checkbox";
import { FieldValue } from "../shared/FieldValue";

type Config = Record<string, unknown>;
type FieldRow = { name: string; value: unknown; remove?: boolean };

const emptyField = (): FieldRow => ({ name: "", value: "" });

export default function SetSettings({
  config,
  onChange,
}: {
  config: Config;
  onChange: (p: Config) => void;
}) {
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
        <div className="nce-rule" key={i}>
          <div className="nce-row">
            <div className="nce-control nce-grow">
              <label>欄位名稱</label>
              <input
                placeholder="例如 total"
                value={f.name}
                onChange={(e) => modify(i, { name: e.target.value })}
              />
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
              onClick={() => setFields(fields.filter((_, j) => i !== j))}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {!f.remove && (
            <FieldValue
              label="欄位值"
              value={f.value}
              onChange={(v) => modify(i, { value: v })}
            />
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
