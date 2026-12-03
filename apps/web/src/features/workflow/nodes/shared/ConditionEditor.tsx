import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { validateConditionConfig } from "../../../../../../../packages/shared/src/conditionConfig.js";
import type { JsonValue } from "../../../../../../../packages/shared/src/workflowData.js";
import { FieldValue, invalidFieldValue } from "./FieldValue";
import { conditionValidationMessage } from "./conditionInput";
import { TypedConditionEditor } from "./TypedConditionEditor";
import { newConditionConfig, operandFromLegacyField, type ConditionForm, type OperandDraft } from "./typedConditionForm";

type Config = Record<string, unknown>;
export type Rule = { field: string; operator: string; value: unknown };

const operatorOptions = [
  ["eq", "等於"],
  ["ne", "不等於"],
  ["gt", "大於"],
  ["gte", "大於或等於"],
  ["lt", "小於"],
  ["lte", "小於或等於"],
  ["contains", "包含"],
  ["empty", "為空"],
  ["notEmpty", "不為空"],
];
export const needsValue = (op: string) => op !== "empty" && op !== "notEmpty";
const emptyRule = (): Rule => ({ field: "", operator: "eq", value: "" });

export function ConditionEditor({ config, onChange }: {
  config: Config;
  onChange: (patch: Config) => void;
}) {
  const [upgrade, setUpgrade] = useState<ConditionForm | null>(null);
  if (Object.hasOwn(config, "conditionVersion")) {
    if (config.conditionVersion !== 2 || !Array.isArray(config.conditions) ||
        (config.combine !== "and" && config.combine !== "or") ||
        config.conditions.some((rule) => !rule || typeof rule !== "object" ||
          !rule.left || typeof rule.left !== "object"))
      return <p role="alert" className="nce-error-banner">條件設定格式不受支援，請在進階 JSON 中修正。</p>;
    return <TypedConditionEditor config={config as ConditionForm} onChange={onChange} />;
  }

  if (upgrade) {
    const error = validateConditionConfig(upgrade);
    return (
      <>
        <p className="nce-description">請逐列選擇型別並核對轉換後的條件。新版的空值與型別規則可能改變分流結果。確認前，流程會繼續使用舊設定。</p>
        <TypedConditionEditor config={upgrade} onChange={(patch) => setUpgrade({ ...upgrade, ...patch })} />
        {error && <p className="nce-description" role="status">{conditionValidationMessage(error)}</p>}
        <div className="nce-row">
          <button type="button" className="nce-add" disabled={!!error} onClick={() => {
            onChange(upgrade);
            setUpgrade(null);
          }}>確認升級</button>
          <button type="button" className="nce-add" onClick={() => setUpgrade(null)}>取消升級</button>
        </div>
      </>
    );
  }

  return (
    <>
      <LegacyConditionEditor config={config} onChange={onChange} />
      <p className="nce-description">目前使用舊版條件。若要使用欄位拖曳、型別選單及預覽，請先升級條件設定。</p>
      <button type="button" className="nce-add" onClick={() => setUpgrade({
        ...newConditionConfig(),
        combine: config.combine === "or" ? "or" : "and",
        conditions: legacyRules(config).map(({ field, operator, value }) => {
          const right: OperandDraft = value === invalidFieldValue
            ? { kind: "invalid", source: "literal", text: "" }
            : typeof value === "string" && /{{\s*[^{}]+\s*}}/.test(value)
              ? { kind: "expression", value }
              : { kind: "literal", value: (value ?? null) as JsonValue };
          return {
            type: "",
            operator,
            left: operandFromLegacyField(String(field ?? "value")),
            ...(needsValue(operator) ? { right } : {}),
          };
        }),
      })}>升級條件設定</button>
    </>
  );
}

function legacyRules(config: Config): Rule[] {
  return Array.isArray(config.conditions) && config.conditions.length
    ? config.conditions as Rule[]
    : [{
      field: String(config.field || "value"),
      operator: String(config.operator || "notEmpty"),
      value: config.value ?? "",
    }];
}

function LegacyConditionEditor({
  config,
  onChange,
}: {
  config: Config;
  onChange: (p: Config) => void;
}) {
  const rules: Rule[] = Array.isArray(config.conditions)
    ? (config.conditions as Rule[])
    : legacyRules(config);
  const setRules = (next: Rule[]) => onChange({ conditions: next });
  const modify = (i: number, p: Partial<Rule>) =>
    setRules(rules.map((r, j) => (i === j ? { ...r, ...p } : r)));
  return (
    <>
      <div className="nce-section-head">
        <h3>Conditions</h3>
        <span>逐筆判斷輸入資料</span>
      </div>
      {rules.map((r, i) => (
        <div className="nce-rule" key={i}>
          {i > 0 && (
            <div className="nce-join">
              {String(config.combine || "and").toUpperCase()}
            </div>
          )}
          <div className="nce-row">
            <div className="nce-control nce-grow">
              <label>欄位路徑</label>
              <input
                value={r.field}
                placeholder="例如 stock 或 user.age"
                onChange={(e) => modify(i, { field: e.target.value })}
              />
            </div>
            <div className="nce-control nce-grow">
              <label>比較方式</label>
              <select
                value={r.operator}
                onChange={(e) => modify(i, { operator: e.target.value })}
              >
                {operatorOptions.map(([id, label]) => (
                  <option value={id} key={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <button
              className="nce-icon-button"
              aria-label="刪除此條件"
              title="刪除此條件"
              disabled={rules.length <= 1}
              onClick={() => setRules(rules.filter((_, j) => i !== j))}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {needsValue(r.operator) && (
            <FieldValue
              key={`${i}-${r.operator}`}
              label="比較值"
              value={r.value}
              onChange={(v) => modify(i, { value: v })}
            />
          )}
        </div>
      ))}
      <button
        className="nce-add"
        onClick={() => setRules([...rules, emptyRule()])}
      >
        <Plus size={15} /> 新增條件
      </button>
      {rules.length > 1 && (
        <div className="nce-control">
          <label>多條條件如何組合</label>
          <select
            value={String(config.combine || "and")}
            onChange={(e) => onChange({ combine: e.target.value })}
          >
            <option value="and">AND — 全部條件都符合</option>
            <option value="or">OR — 符合任一條件</option>
          </select>
        </div>
      )}
    </>
  );
}
