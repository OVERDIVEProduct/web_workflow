import { Plus, Trash2, X } from "lucide-react";
import { useContext, useId, useRef, useState, type KeyboardEvent, type ClipboardEvent } from "react";
import Checkbox from "../../../../components/ui/Checkbox";
import {
  conditionOperators,
  type ConditionType,
  type TypedConditionConfig,
} from "../../../../../../../packages/shared/src/conditionConfig.js";
import type { ConditionDraft, ConditionForm, OperandDraft } from "./typedConditionForm";
import { ConditionFieldMapping, type InputFieldReference } from "./conditionFieldMapping";
import { chooseConditionOperator, defaultLiteral, emptyOperandHistory, formatFieldExpression, mapConditionLeft, operandFromFieldReference, parseConditionExpression, parseFixedValue, rememberOperand, sampleOperand, travelOperandHistory } from "./conditionInput";

import { literalMatches, operandFromMapping, parsePastedOperand, valueType } from "./smartOperandInput";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

const labels: Record<ConditionType, string> = {
  string: "文字", number: "數字", dateTime: "日期與時間",
  boolean: "布林", array: "陣列", object: "物件",
};
const operatorLabels: Record<string, string> = {
  exists: "存在", notExists: "不存在", empty: "為空", notEmpty: "不為空",
  eq: "等於", ne: "不等於", gt: "大於", gte: "大於或等於", lt: "小於", lte: "小於或等於",
  contains: "包含", notContains: "不包含", startsWith: "開頭為", notStartsWith: "開頭不是",
  endsWith: "結尾為", notEndsWith: "結尾不是", isTrue: "為真", isFalse: "為假",
  before: "早於", beforeOrEqual: "早於或等於", after: "晚於", afterOrEqual: "晚於或等於",
  lengthEq: "長度等於", lengthNe: "長度不等於", lengthGt: "長度大於",
  lengthGte: "長度大於或等於", lengthLt: "長度小於", lengthLte: "長度小於或等於",
};

function OperandInput({ label, operand, expected, onChange, onReference }: {
  label: string;
  operand: OperandDraft;
  expected: string;
  onChange: (operand: OperandDraft) => void;
  onReference: (reference: InputFieldReference) => void;
}) {
  const { language } = usePreferences();
  const mapping = useContext(ConditionFieldMapping);
  const [editingText, setEditingText] = useState<string | null>(null);
  const history = useRef(emptyOperandHistory());
  const inputRef = useRef<HTMLInputElement>(null);
  const booleanOptionsId = useId();
  const mode = operand.kind === "invalid" ? (operand.source === "literal" ? "literal" : "expression") : operand.kind;
  const fixed = mode === "literal";
  // Keep mixed scalar values explicit, and preserve existing values until edited.
  const literalType = expected === "scalar" || expected === "any" ?
    operand.kind === "invalid" && operand.valueType ? (operand.valueType === "scalar" ? "json" : operand.valueType) :
    operand.kind === "literal" && typeof operand.value === "number" ? "number" :
    operand.kind === "literal" && typeof operand.value === "boolean" ? "boolean" :
    operand.kind === "literal" && typeof operand.value === "string" ? "string" : "json" : expected;
  const text = operand.kind === "invalid" ? operand.text :
    operand.kind === "path" ? formatFieldExpression(operand.segments) :
    operand.kind === "literal" ? (typeof operand.value === "string" ? operand.value : JSON.stringify(operand.value)) : operand.value;
  const displayed = editingText ?? text;
  const blank = !displayed.trim() && !fixed;
  const invalid = operand.kind === "invalid" || blank;
  const snapshot = () => ({ operand, text: displayed });
  const remember = () => { history.current = rememberOperand(history.current, snapshot()); };
  const edit = (next: OperandDraft, raw: string | null = null) => {
    remember();
    setEditingText(raw);
    onChange(next);
  };
  const applyReference = (reference: InputFieldReference) => {
    remember();
    setEditingText(null);
    if (reference.valueSource) onChange(operandFromMapping(reference));
    else onReference(reference);
  };
  const handleHistory = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    event.stopPropagation();
    const next = travelOperandHistory(history.current, snapshot(), key === "y" || event.shiftKey);
    if (next) {
      history.current = next.history;
      setEditingText(next.edit.text);
      onChange(next.edit.operand);
    }
  };
  const fixedValue = (raw: string) => parseFixedValue(raw, expected === "scalar" && literalType === "json" ? "scalar" : literalType);
  const handlePaste = (event: ClipboardEvent) => {
    if (!event.clipboardData.types.includes("text/plain")) return;
    const raw = event.clipboardData.getData("text/plain");
    const target = event.target;
    if (target !== inputRef.current || !(target instanceof HTMLInputElement)) return;
    event.preventDefault();
    event.stopPropagation();
    // Preserve normal insertion when only part of a text field is selected.
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const whole = start === null || end === null || (start === 0 && end === displayed.length) || displayed === "";
    if (whole) {
      const next = parsePastedOperand(raw, expected, operand);
      edit(next, null);
    } else {
      const next = displayed.slice(0, start) + raw + displayed.slice(end);
      edit(fixed ? fixedValue(next) : parseConditionExpression(next), next);
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(start + raw.length, start + raw.length));
    }
  };
  const clear = () => {
    edit(fixed ? fixedValue("") : parseConditionExpression(""), "");
    inputRef.current?.focus();
  };
  const sample = sampleOperand(operand, mapping?.sourceItems, mapping?.previewContext);
  const sampleText = sample.value === undefined ? "欄位不存在" : JSON.stringify(sample.value);
  const sampleType = sample.value === null ? "null" : Array.isArray(sample.value) ? "array" : typeof sample.value;
  const literalMismatch = operand.kind === "literal" && !literalMatches(operand.value, expected);
  const mismatch = sample.available && !fixed && expected !== "any" && sample.value != null &&
    (expected === "scalar" ? !["string", "number", "boolean"].includes(sampleType) : sampleType !== (expected === "dateTime" ? "string" : expected));
  const changeMode = (next: "fixed" | "expression") => {
    if (next === "fixed" && !fixed) edit(displayed && ["string", "any", "scalar"].includes(expected) ? { kind: "literal", value: displayed } : defaultLiteral(expected === "any" ? "string" : expected));
    if (next === "expression" && fixed) edit(displayed.includes("{{") ? parseConditionExpression(displayed) : { kind: "path", segments: [] });
  };
  return (
    <div className="nce-control nce-grow nce-condition-operand" data-field-drop={mapping?.dragging || undefined}
      onKeyDown={handleHistory} onPasteCapture={handlePaste} onDragEnterCapture={mapping?.over} onDragOverCapture={mapping?.over}
      onDropCapture={mapping ? (event) => { const reference = mapping.drop(event); if (reference) applyReference(reference); } : undefined}>
      <div className="nce-value-head"><label>{label}</label>
        <div className="nce-condition-modes" role="group" aria-label={`${label}模式`}>
          <button type="button" aria-pressed={fixed} onClick={() => changeMode("fixed")}>Fixed</button>
          <button type="button" aria-pressed={!fixed} onClick={() => changeMode("expression")}>Expression</button>
        </div>
      </div>
      {fixed && (expected === "scalar" || expected === "any") && <select className="nce-field-control" aria-label={`${label}固定值型別`} value={literalType}
        onChange={e => edit(defaultLiteral(e.target.value))}>
        <option value="string">文字</option><option value="number">數字</option><option value="boolean">布林</option><option value="json">JSON（進階）</option>
      </select>}
      <div className="nce-condition-value-row">
        {/* Native text controls may consume a drop; use a dedicated hit surface
            only for an active internal mapping drag. Normal editing stays untouched. */}
        <span className="nce-condition-drop-surface" aria-hidden={!mapping?.dragging} title={mapping?.dragHint ?? undefined}>
          {mapping?.dragHint && <span>{language === "zh-TW" ? "放開：" : "Drop: "}{mapping.dragHint}</span>}
        </span>
        <input ref={inputRef} aria-label={label} aria-invalid={invalid || undefined}
          className={`nce-field-control${!fixed ? " nce-condition-expression" : ""}`}
          inputMode={fixed && literalType === "number" ? "decimal" : undefined}
          list={fixed && literalType === "boolean" ? booleanOptionsId : undefined}
          value={displayed} onChange={e => {
            const raw = e.target.value;
            edit(fixed ? fixedValue(raw) : parseConditionExpression(raw), raw);
          }} onBlur={() => setEditingText(null)}
          spellCheck={false} placeholder={fixed ? (literalType === "dateTime" ? "2026-12-02T00:00:00Z" : literalType === "boolean" ? "true / false" : "輸入或貼上比較值") : "拖入 Key，或貼上 {{$json.price}}"} />
        {fixed && literalType === "boolean" && <datalist id={booleanOptionsId}><option value="true"/><option value="false"/></datalist>}
        <button type="button" className="nce-icon-button nce-condition-clear" aria-label={`${t(language, "workflowClear")}${label}`} title={`${t(language, "workflowClear")}${label}`}
          disabled={displayed === ""} onClick={clear}><X size={16} aria-hidden="true" /></button>
      </div>
      {literalMismatch && operand.kind === "literal" && <small role="status" className="nce-error">固定值型別為 {valueType(operand.value)}，比較型別為 {expected}。原值已保留；請確認比較方式或自動轉換型別。</small>}
      {!fixed && <small className="nce-condition-preview" aria-live="polite">{blank ? "尚未設定，請拖入欄位或輸入 Expression。" : invalid ? "Expression 尚未完成或不受支援。" : sample.available ? `第一筆 INPUT：${sampleText?.slice(0, 240)}` : "目前無法預覽此 Expression（預覽支援簡單路徑）。"}</small>}
      {mismatch && <small role="status">樣本型別為 {sampleType}，比較型別為 {expected}。請確認型別或啟用自動轉換。</small>}
      {mapping?.selected && <button type="button" className="nce-add" aria-label={`套用選取欄位至${label}`}
        onClick={() => { if (mapping.selected) applyReference(mapping.selected); }}>套用 {mapping.selectionHint}</button>}
      {fixed && literalType === "dateTime" && <small>ISO 8601 日期時間，須包含時區（例如 +08:00 或 Z）。</small>}
      {invalid && <small className="nce-error" role="status">{!fixed ? "請設定有效的 Expression；未完成的變更不會套用或執行。" : `請輸入有效的${literalType === "number" ? "數字" : "值"}。`}</small>}
    </div>
  );
}

export function TypedConditionEditor({ config, onChange }: {
  config: ConditionForm;
  onChange: (patch: Partial<ConditionForm>) => void;
}) {
  const { language } = usePreferences();
  const { conditions } = config;
  // Local keys keep input/history state attached to its own rule after deletion.
  const nextKey = useRef(0);
  const [ruleKeys, setRuleKeys] = useState(() => conditions.map(() => nextKey.current++));
  const changeRule = (index: number, rule: ConditionDraft) =>
    onChange({ conditions: conditions.map((current, i) => i === index ? rule : current) });
  return (
    <>
      <div className="nce-section-head"><h3>{t(language, "workflowConditions")}</h3><span>{t(language, "workflowEvaluateEachInputItem")}</span></div>
      <small className="nce-condition-preview">{t(language, "workflowConditionPasteHelp")}</small>
      {conditions.map((rule, index) => {
        const operators = rule.type && Object.hasOwn(conditionOperators, rule.type)
          ? conditionOperators[rule.type] : undefined;
        const expected = operators?.[rule.operator];
        return (
          <div className="nce-rule" key={ruleKeys[index] ?? `rule-${index}`}>
            {index > 0 && <div className="nce-control nce-condition-join"><select className="nce-field-control" aria-label={`條件 ${index + 1} 組合`} value={config.combine}
              onChange={e => onChange({ combine: e.target.value as TypedConditionConfig["combine"] })}>
              <option value="and">AND — 全部符合</option><option value="or">OR — 任一符合</option>
            </select></div>}
            <div className="nce-condition-stack">
              <OperandInput label={t(language, "workflowConditionLeft", { number: index + 1 })} operand={rule.left}
                expected={rule.operator === "exists" || rule.operator === "notExists" ? "any" : rule.type || "string"}
                onChange={(left) => changeRule(index, { ...rule, left })}
                onReference={reference => changeRule(index, mapConditionLeft(rule, reference))} />
              <div className="nce-row">
                <div className="nce-control nce-grow">
              <label>{t(language, "workflowConditionTypeAndComparison")}</label>
                  <select className="nce-field-control" aria-label={`條件 ${index + 1} 比較方式`} value={rule.type && rule.operator && operators && Object.hasOwn(operators, rule.operator) ? `${rule.type}:${rule.operator}` : ""}
                    onChange={e => { const [type, operator] = e.target.value.split(":"); changeRule(index, chooseConditionOperator(rule, type as ConditionType, operator)); }}>
                    <option value="" disabled>選擇比較方式</option>
                    {Object.entries(labels).map(([type]) => <optgroup key={type} label={type === "string" ? t(language, "workflowConditionString") : labels[type as ConditionType]}>
                      {Object.keys(conditionOperators[type as ConditionType]).map(op => <option key={op} value={`${type}:${op}`}>{type === "string" ? t(language, "workflowConditionString") : labels[type as ConditionType]} · {type === "string" && op === "eq" ? t(language, "workflowConditionEquals") : operatorLabels[op]}</option>)}
                    </optgroup>)}
                  </select>
                </div>
                <button type="button" className="nce-icon-button" aria-label={`刪除條件 ${index + 1}`}
                  disabled={conditions.length <= 1} onClick={() => { setRuleKeys(keys => keys.filter((_, i) => i !== index)); onChange({ conditions: conditions.filter((_, i) => i !== index) }); }}><Trash2 size={16} /></button>
              </div>
              {expected && rule.right && <OperandInput label={t(language, "workflowConditionRight", { number: index + 1 })} operand={rule.right}
                expected={expected} onChange={(right) => changeRule(index, { ...rule, right })}
                onReference={reference => changeRule(index, { ...rule, right: operandFromFieldReference(reference) })} />}
            </div>
          </div>
        );
      })}
      <button type="button" className="nce-add" onClick={() => {
        const key = nextKey.current++;
        setRuleKeys(keys => [...keys, key]);
        onChange({ conditions: [...conditions, { type: "string", operator: "exists", left: { kind: "path", segments: [] } }] });
      }}><Plus size={15} /> {t(language, "workflowConditionAdd")}</button>
      <label className="nce-check"><Checkbox checked={config.typeValidation === "loose"}
        onChange={(e) => onChange({ typeValidation: e.target.checked ? "loose" : "strict" })} /> {t(language, "workflowConditionConvertTypes")}</label>
      <label className="nce-check"><Checkbox checked={config.ignoreCase}
        onChange={(e) => onChange({ ignoreCase: e.target.checked })} /> {t(language, "workflowConditionIgnoreCase")}</label>
    </>
  );
}
