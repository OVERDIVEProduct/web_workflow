import { useEffect, useId, useRef, useState, type ChangeEvent, type PointerEvent } from "react";
import BoardPreviewCanvas, { type PreviewGraph } from "./BoardPreviewCanvas";
import { calculatePreviewLayout, type PreviewPageSize, type PreviewSettings } from "./previewLayout";
import { loadPreviewSettings, savePreviewSettings } from "./previewPreferences";
import { useBoardPresentation } from "./useBoardPresentation";
import "@xyflow/react/dist/style.css";
import "./boardPreview.css";

const presetOptions = ["A3", "A4", "A5", "Letter", "16:9", "4:3", "custom"] as const;
type Draft = {
  preset: PreviewPageSize["preset"];
  width: string;
  height: string;
  percent: string;
  orientation: PreviewSettings["orientation"];
  margins: PreviewSettings["margins"];
  mode: PreviewSettings["scale"]["mode"];
  showGrid: boolean;
};

type Props = PreviewGraph & {
  onClose: () => void;
  /** Existing account ID; omit to use the account already cached by the app. */
  accountId?: string | null;
};

function currentAccountId() {
  try {
    return localStorage.getItem("overdrive:registered-account-id") || null;
  } catch {
    return null;
  }
}

function makeDraft(settings: PreviewSettings): Draft {
  return {
    preset: settings.pageSize.preset,
    width: settings.pageSize.preset === "custom" ? String(settings.pageSize.width) : "1123",
    height: settings.pageSize.preset === "custom" ? String(settings.pageSize.height) : "794",
    orientation: settings.orientation,
    margins: settings.margins,
    mode: settings.scale.mode,
    percent: settings.scale.mode === "custom" ? String(settings.scale.percent) : "100",
    showGrid: settings.showGrid,
  };
}

function readDraft(draft: Draft): PreviewSettings {
  return {
    pageSize: draft.preset === "custom"
      ? { preset: "custom", width: Number(draft.width), height: Number(draft.height) }
      : { preset: draft.preset },
    orientation: draft.orientation,
    margins: draft.margins,
    scale: draft.mode === "custom" ? { mode: "custom", percent: Number(draft.percent) } : { mode: draft.mode },
    showGrid: draft.showGrid,
  };
}

const validationMessages = {
  "page-size": "請輸入大於 0 的有效寬度與高度。",
  margins: "頁面尺寸不足以保留四周各 10 mm 的邊界。",
  scale: "請輸入 10%～200% 的縮放比例。",
};

export default function BoardPreview(props: Props) {
  const accountId = props.accountId === undefined ? currentAccountId() : props.accountId;
  return <PreviewSettingsPanel key={accountId ? `account:${accountId}` : "guest"} {...props} accountId={accountId} />;
}

function PreviewSettingsPanel({ accountId, onClose, ...graph }: Omit<Props, "accountId"> & { accountId: string | null }) {
  const titleId = useId();
  const presentation = useBoardPresentation();
  const drag = useRef<{ pointerId: number; clientX: number; clientY: number; x: number; y: number; scale: number }>(null);
  const [settings, setSettings] = useState(() => loadPreviewSettings(accountId));
  const [draft, setDraft] = useState(() => makeDraft(settings));
  const [offset, setOffset] = useState(() => ({
    x: settings.offset ? String(settings.offset.x) : "",
    y: settings.offset ? String(settings.offset.y) : "",
  }));
  const x = Number(offset.x);
  const y = Number(offset.y);
  const invalidOffset = ![x, y].every(Number.isFinite);
  const proposed = readDraft(draft);
  const validation = calculatePreviewLayout(proposed, null);
  const reason = validation.status === "invalid" ? validation.reason : null;
  const error = reason && reason in validationMessages
    ? validationMessages[reason as keyof typeof validationMessages] : null;

  function update<K extends keyof Draft>(field: K, value: Draft[K]) {
    const next = { ...draft, [field]: value };
    setDraft(next);
    const candidate = readDraft(next);
    if (calculatePreviewLayout(candidate, null).status !== "invalid") setSettings(candidate);
  }

  useEffect(() => {
    if (!invalidOffset) savePreviewSettings(accountId, { ...settings, offset: { x, y } });
  }, [accountId, settings, invalidOffset, x, y]);

  const numberField = (field: "width" | "height" | "percent") => (event: ChangeEvent<HTMLInputElement>) => update(field, event.target.value);

  function beginPan(event: PointerEvent<HTMLElement>) {
    if (!presentation.presenting || settings.scale.mode === "fit" || event.button !== 0
      || !(event.target instanceof Element) || !event.target.closest(".board-preview-area")) return;
    const paper = event.currentTarget.querySelector(".board-preview-paper");
    const layout = calculatePreviewLayout(settings, null);
    if (!paper || layout.status === "invalid") return;
    const scale = paper.getBoundingClientRect().width / layout.page.width;
    if (!Number.isFinite(scale) || scale <= 0) return;
    drag.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, x, y, scale };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function adjustPosition(nextX: number, nextY: number) {
    if ([nextX, nextY].every(Number.isFinite)) setOffset({ x: String(nextX), y: String(nextY) });
  }

  return (
    <section ref={presentation.surface} tabIndex={-1} className="board-preview-dialog"
      role={presentation.presenting ? undefined : "region"}
      aria-label={presentation.presenting ? "白板展示" : undefined}
      aria-labelledby={presentation.presenting ? undefined : titleId}
      data-presenting={presentation.presenting}
      data-can-pan={settings.scale.mode !== "fit"}
      onPointerMove={event => {
        presentation.revealControls();
        const start = drag.current;
        if (start?.pointerId === event.pointerId) adjustPosition(
          start.x + (event.clientX - start.clientX) / start.scale,
          start.y + (event.clientY - start.clientY) / start.scale,
        );
      }}
      onPointerDown={event => {
        presentation.revealControls();
        beginPan(event);
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        presentation.revealControls();
        if (event.key === "Escape") {
          if (presentation.presenting) presentation.leave();
          event.preventDefault();
          event.stopPropagation();
        } else if (presentation.presenting && settings.scale.mode !== "fit") {
          const steps: Record<string, readonly [number, number]> = {
            ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10],
          };
          const step = steps[event.key];
          if (step) {
            event.preventDefault();
            adjustPosition(x + step[0], y + step[1]);
          }
        }
      }}
    >
      <header className="board-preview-header" hidden={presentation.presenting}>
        <h2 id={titleId}>白板預覽</h2>
        <button className="board-preview-close" type="button" aria-label="關閉預覽" onClick={onClose}>×</button>
      </header>
      <div className="board-preview-body">
        <BoardPreviewCanvas {...graph} settings={settings} offset={invalidOffset ? { x: 0, y: 0 } : { x, y }} />
        <aside className="board-preview-settings" aria-label="預覽設定" hidden={presentation.presenting}>
          <label>頁面尺寸
            <select value={draft.preset} onChange={event => update("preset", event.target.value as Draft["preset"])}>
              {presetOptions.map(preset => <option key={preset} value={preset}>{preset === "custom" ? "自訂尺寸" : preset}</option>)}
            </select>
          </label>
          {draft.preset === "custom" && <div className="board-preview-fields">
            <label>寬度（px）<input type="number" value={draft.width} onChange={numberField("width")} aria-invalid={reason === "page-size" || reason === "margins"} /></label>
            <label>高度（px）<input type="number" value={draft.height} onChange={numberField("height")} aria-invalid={reason === "page-size" || reason === "margins"} /></label>
          </div>}
          <label>頁面方向
            <select value={draft.orientation} onChange={event => update("orientation", event.target.value as Draft["orientation"])}>
              <option value="portrait">直向</option><option value="landscape">橫向</option>
            </select>
          </label>
          <label>縮放方式
            <select value={draft.mode} onChange={event => update("mode", event.target.value as Draft["mode"])}>
              <option value="fit">適應頁面</option><option value="actual">原始大小（100%）</option><option value="custom">自訂比例</option>
            </select>
          </label>
          {draft.mode === "custom" && <label>縮放比例（%）
            <input type="number" min="10" max="200" step="any" value={draft.percent} onChange={numberField("percent")} aria-invalid={reason === "scale"} />
          </label>}
          <label>頁面邊界
            <select value={draft.margins} onChange={event => update("margins", event.target.value as Draft["margins"])}>
              <option value="normal">一般邊界（10 mm）</option><option value="none">無邊界</option>
            </select>
          </label>
          <label className="board-preview-checkbox">
            <input type="checkbox" checked={draft.showGrid} onChange={event => update("showGrid", event.target.checked)} />顯示背景格線
          </label>
          {settings.scale.mode !== "fit" && <fieldset>
            <legend>展示位置偏移（px）</legend>
            <div className="board-preview-fields">
              <label>水平<input type="number" value={offset.x} placeholder="0" onChange={event => setOffset({ ...offset, x: event.target.value })} /></label>
              <label>垂直<input type="number" value={offset.y} placeholder="0" onChange={event => setOffset({ ...offset, y: event.target.value })} /></label>
            </div>
          </fieldset>}
          {(error || invalidOffset) && <p className="board-preview-error" role="alert">{error ?? "請輸入有效的偏移位置。"}</p>}
          <footer>
            <button type="button" onClick={onClose}>取消</button>
            <button ref={presentation.launchButton} type="button" className="primary-button" disabled={!!error || invalidOffset}
              onClick={presentation.start}>開始展示</button>
          </footer>
        </aside>
      </div>
      {presentation.presenting && <button
        ref={presentation.exitButton} type="button" className="board-preview-exit"
        data-visible={presentation.controlsVisible} onFocus={presentation.revealControls}
        onBlur={presentation.revealControls} onClick={presentation.leave}
      >退出展示</button>}
    </section>
  );
}
