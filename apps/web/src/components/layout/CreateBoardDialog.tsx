import { useEffect, useRef, useState, type FormEvent } from 'react';
import { saveBoard, type Board } from '../../features/workflow/boards';

const modes = ['n8n', '白板', '心智圖', '流程圖', '便利貼', '範本選擇'];

export default function CreateBoardDialog({ onClose, onCreate, projectId }: { onClose: () => void; onCreate: (board: Board) => void; projectId?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');

  useEffect(() => { ref.current?.showModal(); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name')).trim();
    if (!name) {
      setError('請輸入白板名稱。');
      return;
    }
    const board: Board = {
      id: `board-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
      name,
      owner: 'self',
      ownerName: localStorage.getItem(accountNameKey)?.trim() || '我',
      createdAt: Date.now(),
<<<<<<< Updated upstream
      width: Number(data.get('width')) || undefined,
      height: Number(data.get('height')) || undefined,
      pixelRatio: Number(data.get('pixelRatio')) || undefined,
=======
      ...(projectId ? { projectId } : {}),
      ...values,
>>>>>>> Stashed changes
    };
    try {
      saveBoard(board);
    } catch {
      setError('無法在此瀏覽器儲存白板，請再試一次。');
      return;
    }
    onCreate(board);
  }

  return <dialog ref={ref} className="board-dialog" aria-labelledby="create-title" onCancel={onClose}>
    <div className="section-heading">
      <h2 id="create-title">建立新設計</h2>
      <button type="button" className="icon-control" aria-label="關閉" onClick={onClose}>×</button>
    </div>
    <form className="board-form" onSubmit={submit}>
      <label>白板名稱<input className="field-control" name="name" required maxLength={80} /></label>
      <div className="dimension-grid">
        <label>長度<input className="field-control" name="height" type="number" min="1" /></label>
        <label>寬度<input className="field-control" name="width" type="number" min="1" /></label>
        <label>像素<input className="field-control" name="pixelRatio" type="number" min="0.01" step="any" /></label>
      </div>
      <p className="notice">尺寸可留空。n8n 白板採自由畫布，尺寸只記錄在白板資料。</p>
      <fieldset>
        <legend>白板模式</legend>
        <div className="mode-grid">
          {modes.map(mode => <label key={mode} className="mode-option">
            <input type="radio" name="mode" value={mode} defaultChecked={mode === 'n8n'} disabled={mode !== 'n8n'} />
            {mode}{mode !== 'n8n' && <small>尚未開放</small>}
          </label>)}
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary-button">建立</button>
    </form>
  </dialog>;
}
import { accountNameKey } from '../../features/profile/api/registrationApi';
