import { useEffect, useState } from "react";

const jsonText = (v: unknown) =>
  typeof v === "string" ? v : JSON.stringify(v ?? null, null, 2);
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
      return JSON.parse(value);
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
        : value !== null && typeof value === "object"
          ? "json"
          : "string";
  const [mode, setMode] = useState<"string" | "number" | "boolean" | "json">(
    initialType,
  );
  const [draft, setDraft] = useState(jsonText(value));
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (value !== invalidFieldValue) setDraft(jsonText(value));
  }, [value]);
  const update = (s: string, m = mode) => {
    setDraft(s);
    try {
      onChange(parseTyped(s, m));
      setMessage("");
    } catch (e) {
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
          value={draft === "true" ? "true" : "false"}
          onChange={(e) => update(e.target.value)}
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      ) : mode === "json" ? (
        <textarea
          rows={3}
          spellCheck={false}
          value={draft}
          onChange={(e) => update(e.target.value)}
        />
      ) : (
        <input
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
