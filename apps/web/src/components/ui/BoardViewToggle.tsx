export default function BoardViewToggle({ list, onChange }: {
  list: boolean;
  onChange: (list: boolean) => void;
}) {
  return <div className="board-view-toggle" role="group" aria-label="白板檢視方式">
    <button type="button" className="icon-control" aria-label="格狀卡片" aria-pressed={!list} onClick={() => onChange(false)}>
      <span className="recent-view-icon grid-view-icon" aria-hidden="true" />
    </button>
    <button type="button" className="icon-control" aria-label="橫式卡片" aria-pressed={list} onClick={() => onChange(true)}>
      <span className="recent-view-icon list-view-icon" aria-hidden="true" />
    </button>
  </div>;
}
