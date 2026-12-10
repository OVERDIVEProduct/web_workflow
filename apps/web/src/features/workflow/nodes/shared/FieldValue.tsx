import { useEffect, useRef, useState } from "react";

const jsonText = (v: unknown) =>
  typeof v === "string" ? v : (JSON.stringify(v ?? null, null, 2) ?? "");
export const invalidFieldValue = Symbol("invalid field value");
const parseTyped = (
  value: string,
  mode: "string" | "number" | "boolean" | "json",
): unknown => {
  if (mode === "number") {
    if (value.trim() === "") throw Error("數字欄位不可空白");
    const n = Number(value);
    if (!Number.isFinite(n)) throw Error("請輸入有效數字");
    return n;
  }
  if (mode === "boolean") return value === "true";
  if (mode === "json") {
    try {
      return JSON.parse(value, (_key, v: unknown) => { if (typeof v === "number" && !Number.isFinite(v)) throw Error("無效數字"); return v; });
    } catch {
      throw Error("JSON 格式不正確");
    }
  }
  return value;
};
export function FieldValue({
  value,
  onChange,
  label,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  label?: string;
}) {
  const initialType =
    typeof value === "number"
      ? "number"
      : typeof value === "boolean"
        ? "boolean"
        : typeof value === "object"
          ? "json"
          : "string";
  const [mode, setMode] = useState<"string" | "number" | "boolean" | "json">(
    initialType,
  );
  const [draft, setDraft] = useState(jsonText(value));
  const [message, setMessage] = useState("");
  const emitted = useRef<{ value: unknown } | null>(null);
  useEffect(() => {
    if (emitted.current && Object.is(emitted.current.value, value)) { emitted.current = null; return; }
    emitted.current = null;
    if (value === invalidFieldValue) return;
    setDraft(jsonText(value));
    setMode(typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : typeof value === "object" ? "json" : "string");
    setMessage("");
  }, [value]);
  const update = (s: string, m = mode) => {
    setDraft(s);
    try {
      const parsed = parseTyped(s, m);
      emitted.current = { value: parsed };
      onChange(parsed);
      setMessage("");
    } catch (e) {
      emitted.current = { value: invalidFieldValue };
      onChange(invalidFieldValue);
      setMessage(e instanceof Error ? e.message : "輸入錯誤");
    }
  };
  const setType = (m: "string" | "number" | "boolean" | "json") => {
    setMode(m);
    let s = draft;
    if (m === "boolean") s = "false";
    else if (m === "number" && !Number.isFinite(Number(draft))) s = "0";
    else if (m === "json") {
      try {
        JSON.parse(s);
      } catch {
        s = "{}";
      }
    }
    update(s, m);
  };
  return (
    <div className="nce-value">
      <div className="nce-value-head">
        <span>{label || "Value"}</span>
        <select
          aria-label="欄位資料型別"
          value={mode}
          onChange={(e) => setType(e.target.value as typeof mode)}
        >
          <option value="string">String / Expression</option>
          <option value="number">Number</option>
          <option value="boolean">Boolean</option>
          <option value="json">JSON</option>
        </select>
      </div>
      {mode === "boolean" ? (
        <select
          aria-label={label || "Value"}
          value={draft === "true" ? "true" : "false"}
          onChange={(e) => update(e.target.value)}
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      ) : mode === "json" ? (
        <textarea
          aria-label={label || "Value"}
          rows={3}
          spellCheck={false}
          value={draft}
          onChange={(e) => update(e.target.value)}
        />
      ) : (
        <input
          aria-label={label || "Value"}
          type={mode === "number" ? "number" : "text"}
          value={draft}
          placeholder={mode === "string" ? "固定值或 {{$json.name}}" : "0"}
          onChange={(e) => update(e.target.value)}
        />
      )}
      {message && (
        <small className="nce-error">{message}（儲存前請修正）</small>
      )}
    </div>
  );
}
