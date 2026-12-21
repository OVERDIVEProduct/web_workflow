import { usePreferences } from '../../features/preferences/preferences';
import { t } from '../../features/preferences/translations';

export default function BoardViewToggle({ list, onChange, label }: {
  list: boolean;
  onChange: (list: boolean) => void;
  label?: string;
}) {
  const { language } = usePreferences();
  return <div className="board-view-toggle" role="group" aria-label={label ?? t(language, 'boardViewLabel')}>
    <button type="button" className="icon-control" aria-label={t(language, 'boardGridView')} aria-pressed={!list} onClick={() => onChange(false)}>
      <span className="recent-view-icon grid-view-icon" aria-hidden="true" />
    </button>
    <button type="button" className="icon-control" aria-label={t(language, 'boardListView')} aria-pressed={list} onClick={() => onChange(true)}>
      <span className="recent-view-icon list-view-icon" aria-hidden="true" />
    </button>
  </div>;
}
