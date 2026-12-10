import MappingTarget from "../shared/MappingTarget";
import Checkbox from "../../../../components/ui/Checkbox";
import type { NodeConfig, NodeSettingsProps } from "../nodeDefinition";

export default function SplitOutSettings({ config, onChange }: NodeSettingsProps) {
  return (
    <>
      <div className="nce-section-head">
        <h3>Split Out</h3>
        <span>將陣列中的每個值拆成一筆資料</span>
      </div>
      <div className="nce-control">
        <label htmlFor="split-out-field-path">陣列欄位路徑</label>
        <MappingTarget label="陣列欄位路徑" kind="arrayPath" clearValue={()=>""} value={String(config.fieldPath ?? config.field ?? "")} fromMapping={m=>String(m.value)} onChange={fieldPath=>onChange({fieldPath})}>
        <input
          id="split-out-field-path"
          placeholder={'例如 items 或 order.lines'}
          value={String(config.fieldPath ?? config.field ?? "")}
          onChange={(event) => onChange({ fieldPath: event.target.value } satisfies NodeConfig)}
        />
        </MappingTarget>
      </div>
      <label className="nce-check">
        <Checkbox
          checked={config.includeOtherFields !== false}
          onChange={(event) => onChange({ includeOtherFields: event.target.checked })}
        />{" "}
        保留其他欄位（拆分值會取代原陣列欄位）
      </label>
      <p className="nce-footnote">空陣列會輸出 0 筆；欄位不存在或不是陣列時，節點會回報錯誤。</p>
    </>
  );
}
