import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import BoardPreviewCanvas, { type PreviewGraph } from "./BoardPreviewCanvas";
import { defaultPreviewSettings } from "./previewLayout";
import { useBoardPresentation } from "./useBoardPresentation";
import "@xyflow/react/dist/style.css";
import "./boardPreview.css";

const settings = { ...defaultPreviewSettings, margins: "none" } as const;

export default function BoardPreview({ onClose, ...graph }: PreviewGraph & { onClose: () => void }) {
  const { language } = usePreferences();
  const presentation = useBoardPresentation(onClose);
  return (
    <section ref={presentation.surface} tabIndex={-1} className="board-preview-dialog"
      aria-label={t(language, "presentationBoard")}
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
      >{t(language, "presentationExit")}</button>
    </section>
  );
}
