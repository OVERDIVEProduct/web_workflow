export default function OpenNavButton({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const label = expanded ? "收合側欄" : "展開側欄";
  return <button type="button" className="open-nav" aria-label={label} title={label}
    aria-expanded={expanded} aria-controls="app-sidebar" onClick={onToggle}>
    <span className="open-nav-icon" aria-hidden="true" />
  </button>;
}
