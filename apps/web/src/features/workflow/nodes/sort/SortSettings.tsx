import { Plus, Trash2 } from "lucide-react";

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
        <h3>Sort by</h3>
        <span>由上往下依序排序</span>
      </div>
      {fields.map((f, i) => (
        <div className="nce-row nce-sort" key={i}>
          <div className="nce-control nce-grow">
            <label>欄位路徑</label>
            <input
              placeholder="例如 price"
              value={f.field}
              onChange={(e) =>
                setFields(
                  fields.map((x, j) =>
                    i === j ? { ...x, field: e.target.value } : x,
                  ),
                )
              }
            />
          </div>
          <div className="nce-control">
            <label>排序方向</label>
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
              <option value="asc">升冪 A → Z</option>
              <option value="desc">降冪 Z → A</option>
            </select>
          </div>
          <button
            className="nce-icon-button"
            aria-label="刪除此排序欄位"
            disabled={fields.length === 1}
            onClick={() => setFields(fields.filter((_, j) => i !== j))}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <button
        className="nce-add"
        onClick={() => setFields([...fields, emptySort()])}
      >
        <Plus size={15} /> 新增排序欄位
      </button>
    </>
  );
}
