import MappingTarget from "../shared/MappingTarget";
type Config = Record<string, unknown>;

export default function LimitSettings({ config, onChange }: {
  config: Config;
  onChange: (patch: Config) => void;
}) {
  return (
    <>
      <div className="nce-section-head">
        <h3>Limit</h3>
      </div>
      <div className="nce-control">
        <label>Max Items</label>
        <MappingTarget label="Max Items" kind="count" clearValue={()=>""} value={config.count ?? 10} fromMapping={m=>m.value} onChange={count=>onChange({count})}>
        <input
          aria-label="Max Items" type="number"
          min={0}
          step={1}
          value={String(config.count ?? 10)}
          onChange={(e) =>
            onChange({
              count:
                e.target.value === ""
                  ? ""
                  : Number(e.target.value),
            })
          }
        />
        </MappingTarget>
      </div>
      <div className="nce-control">
        <label>Keep</label>
        <select
          value={String(config.position || "first")}
          onChange={(e) => onChange({ position: e.target.value })}
        >
          <option value="first">First Items</option>
          <option value="last">Last Items</option>
        </select>
      </div>
    </>
  );
}
