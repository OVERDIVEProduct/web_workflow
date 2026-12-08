import "./colorOpenButton.css";

export default function ColorOpenButton({ onBack }: { onBack: () => void }) {
  return <button className="color-open" type="button" aria-label="返回畫布" title="返回畫布" onClick={onBack}>
    <span className="color-open-icon" aria-hidden="true" />
  </button>;
}
