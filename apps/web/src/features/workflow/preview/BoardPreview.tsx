import BoardPreviewCanvas, { type PreviewGraph } from "./BoardPreviewCanvas";
import { defaultPreviewSettings } from "./previewLayout";
import { useBoardPresentation } from "./useBoardPresentation";
import "@xyflow/react/dist/style.css";
import "./boardPreview.css";

const settings = { ...defaultPreviewSettings, margins: "none" } as const;

export default function BoardPreview({ onClose, ...graph }: PreviewGraph & { onClose: () => void }) {
  const presentation = useBoardPresentation(onClose);
  return (
    <section ref={presentation.surface} tabIndex={-1} className="board-preview-dialog"
      aria-label="白板展示"
      data-controls-visible={presentation.controlsVisible}
      onWheel={presentation.revealControls}
      onFocus={presentation.revealControls}
      onBlur={presentation.revealControls}
      onPointerMove={presentation.revealControls}
      onPointerLeave={presentation.revealControls}
      onPointerDown={presentation.revealControls}
      onKeyDown={event => {
        presentation.revealControls();
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          presentation.leave();
        }
      }}
    >
      <BoardPreviewCanvas {...graph} settings={settings} offset={{ x: 0, y: 0 }} />
      <button ref={presentation.exitButton} type="button" className="board-preview-exit"
        data-visible={presentation.controlsVisible} onFocus={presentation.revealControls}
        onBlur={presentation.revealControls} onClick={presentation.leave}
      >退出展示</button>
    </section>
  );
}
