import { Check } from "lucide-react";

export default function OutputSettings() {
  return (
    <div className="nce-message">
      <Check size={18} />
      <div>
        <strong>不需要參數</strong>
        <p>Output 記錄每次收到的資料；多條路線獨立執行。</p>
      </div>
    </div>
  );
}
