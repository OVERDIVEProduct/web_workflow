import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';

export default function OpenNavButton({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const { language } = usePreferences();
  const label = t(language, expanded ? "sidebarCollapse" : "sidebarExpand");
  return <button type="button" className="open-nav" aria-label={label} title={label}
    aria-expanded={expanded} aria-controls="app-sidebar" onClick={onToggle}>
    <span className="open-nav-icon" aria-hidden="true" />
  </button>;
}
