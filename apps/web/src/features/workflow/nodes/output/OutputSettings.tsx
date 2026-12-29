import { Check } from "lucide-react";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

export default function OutputSettings() {
  const { language } = usePreferences();
  return (
    <div className="nce-message">
      <Check size={18} />
      <div>
        <strong>{t(language, "workflowOutputNoParameters")}</strong>
        <p>{t(language, "workflowOutputDescription")}</p>
      </div>
    </div>
  );
}
