export default function BoardViewToggle({ list, onChange, label = '白板檢視方式' }: {
  list: boolean;
  onChange: (list: boolean) => void;
  label?: string;
}) {
  return <div className="board-view-toggle" role="group" aria-label={label}>
    <button type="button" className="icon-control" aria-label="格狀卡片" aria-pressed={!list} onClick={() => onChange(false)}>
      <span className="recent-view-icon grid-view-icon" aria-hidden="true" />
    </button>
    <button type="button" className="icon-control" aria-label="橫式卡片" aria-pressed={list} onClick={() => onChange(true)}>
      <span className="recent-view-icon list-view-icon" aria-hidden="true" />
    </button>
  </div>;
}
