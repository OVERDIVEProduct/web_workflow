export default function ManualTriggerSettings({
  initialText,
  onChange,
  onReset,
}: {
  initialText: string;
  onChange: (value: string) => void;
  onReset: () => void;
}) {
  return (
    <div className="nce-control">
      <label htmlFor="initial-items">
        Initial Items (JSON)
      </label>
      <textarea
        id="initial-items"
        rows={11}
        spellCheck={false}
        value={initialText}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        onClick={onReset}
      >
        重置初始資料
      </button>
    </div>
  );
}
