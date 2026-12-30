import { usePreferences } from "../../../preferences/preferences";
import { t, type TranslationKey } from "../../../preferences/translations";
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

const operatorOptions: [string, TranslationKey][] = [
  ["eq", "workflowConditionEquals"],
  ["ne", "condOp_ne"],
  ["gt", "condOp_gt"],
  ["gte", "condOp_gte"],
  ["lt", "condOp_lt"],
  ["lte", "condOp_lte"],
  ["contains", "condOp_contains"],
  ["empty", "condOp_empty"],
  ["notEmpty", "condOp_notEmpty"],
];
export const needsValue = (op: string) => op !== "empty" && op !== "notEmpty";
const emptyRule = (): Rule => ({ field: "", operator: "eq", value: "" });

export function ConditionEditor({ config, onChange }: {
  config: Config;
  onChange: (patch: Config) => void;
}) {
  const { language } = usePreferences();
  const [upgrade, setUpgrade] = useState<ConditionForm | null>(null);
  if (Object.hasOwn(config, "conditionVersion")) {
    if (config.conditionVersion !== 2 || !Array.isArray(config.conditions) ||
        (config.combine !== "and" && config.combine !== "or") ||
        config.conditions.some((rule) => !rule || typeof rule !== "object" ||
          !rule.left || typeof rule.left !== "object"))
      return <p role="alert" className="nce-error-banner">{t(language, "conditionUnsupported")}</p>;
    return <TypedConditionEditor config={config as ConditionForm} onChange={onChange} />;
  }

  if (upgrade) {
    const error = validateConditionConfig(upgrade);
    return (
      <>
        <p className="nce-description">{t(language, "conditionUpgradeHelp")}</p>
        <TypedConditionEditor config={upgrade} onChange={(patch) => setUpgrade({ ...upgrade, ...patch })} />
        {error && <p className="nce-description" role="status">{conditionValidationMessage(error, language)}</p>}
        <div className="nce-row">
          <button type="button" className="nce-add" disabled={!!error} onClick={() => {
            onChange(upgrade);
            setUpgrade(null);
          }}>{t(language, "conditionUpgradeConfirm")}</button>
          <button type="button" className="nce-add" onClick={() => setUpgrade(null)}>{t(language, "conditionUpgradeCancel")}</button>
        </div>
      </>
    );
  }

  return (
    <>
      <LegacyConditionEditor config={config} onChange={onChange} />
      <p className="nce-description">{t(language, "conditionUpgradeNotice")}</p>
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
      })}>{t(language, "conditionUpgrade")}</button>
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
  const { language } = usePreferences();
  const rules: Rule[] = Array.isArray(config.conditions)
    ? (config.conditions as Rule[])
    : legacyRules(config);
  const setRules = (next: Rule[]) => onChange({ conditions: next });
  const modify = (i: number, p: Partial<Rule>) =>
    setRules(rules.map((r, j) => (i === j ? { ...r, ...p } : r)));
  return (
    <>
      <div className="nce-section-head">
        <h3>{t(language, "workflowConditions")}</h3>
        <span>{t(language, "workflowEvaluateEachInputItem")}</span>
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
              <label>{t(language, "conditionFieldPath")}</label>
              <input
                value={r.field}
                placeholder={t(language, "conditionExamplePath")}
                onChange={(e) => modify(i, { field: e.target.value })}
              />
            </div>
            <div className="nce-control nce-grow">
              <label>{t(language, "conditionComparison")}</label>
              <select
                value={r.operator}
                onChange={(e) => modify(i, { operator: e.target.value })}
              >
                {operatorOptions.map(([id, label]) => (
                  <option value={id} key={id}>
                    {t(language, label)}
                  </option>
                ))}
              </select>
            </div>
            <button
              className="nce-icon-button"
              aria-label={t(language, "conditionDelete")}
              title={t(language, "conditionDelete")}
              disabled={rules.length <= 1}
              onClick={() => setRules(rules.filter((_, j) => i !== j))}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {needsValue(r.operator) && (
            <FieldValue
              key={`${i}-${r.operator}`}
              label={t(language, "conditionValue")}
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
        <Plus size={15} /> {t(language, "workflowConditionAdd")}
      </button>
      {rules.length > 1 && (
        <div className="nce-control">
          <label>{t(language, "conditionCombine")}</label>
          <select
            value={String(config.combine || "and")}
            onChange={(e) => onChange({ combine: e.target.value })}
          >
            <option value="and">{t(language, "conditionAnd")}</option>
            <option value="or">{t(language, "conditionOr")}</option>
          </select>
        </div>
      )}
    </>
  );
}
