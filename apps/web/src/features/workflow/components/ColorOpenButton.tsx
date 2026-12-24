import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import "./colorOpenButton.css";

export default function ColorOpenButton({ onBack }: { onBack: () => void }) {
  const { language } = usePreferences();
  return <button className="color-open" type="button" aria-label={t(language, "editorBackToCanvas")} title={t(language, "editorBackToCanvas")} onClick={onBack}>
    <span className="color-open-icon" aria-hidden="true" />
  </button>;
}
