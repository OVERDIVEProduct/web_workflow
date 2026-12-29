import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

export default function ManualTriggerSettings({
  initialText,
  onChange,
  onReset,
}: {
  initialText: string;
  onChange: (value: string) => void;
  onReset: () => void;
}) {
  const { language } = usePreferences();
  return (
    <div className="nce-control">
      <label htmlFor="initial-items">{t(language, "workflowInitialItemsJson")}</label>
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
        {t(language, "workflowResetInitialData")}
      </button>
    </div>
  );
}
