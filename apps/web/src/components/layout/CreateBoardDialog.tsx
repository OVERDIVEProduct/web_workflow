import { useEffect, useRef, useState, type FormEvent } from "react";
import { saveBoard, type Board } from "../../features/workflow/boards";
import { createTemplateBoardSnapshot } from "../../features/workflow/collaboration/useCollaborativeWorkflow";
import { boardTemplates } from "../../features/workflow/templates/catalog";
import { instantiateTemplate, ungroupTemplateNodes } from "../../features/workflow/templates/instantiate";
import { TemplateCards } from "../../features/workflow/templates/TemplateCards";
import { accountNameKey } from "../../features/profile/api/registrationApi";
import "../../features/workflow/components/editorChrome.css";

const modes = ["n8n", "白板", "心智圖", "流程圖", "便利貼", "範本選擇"] as const;
const templateModes = ["心智圖", "流程圖", "範本選擇"] as const;
const directTemplates = { 心智圖: "mind-map", 流程圖: "flowchart" };
const dimensionFields = [
  { name: "height", label: "長度", min: "1" },
  { name: "width", label: "寬度", min: "1" },
  { name: "pixelRatio", label: "像素", min: "0.01", step: "any" },
] as const;

export default function CreateBoardDialog({
  onClose,
  onCreate,
  projectId,
}: {
  onClose: () => void;
  onCreate: (board: Board) => void;
  projectId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const creatingTemplate = useRef(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<(typeof modes)[number]>("n8n");
  const [fields, setFields] = useState({
    name: "",
    height: "",
    width: "",
    pixelRatio: "",
  });
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const localTemplates =
    import.meta.env.DEV &&
    window.location.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(window.location.hostname);
  const enabled = (item: (typeof modes)[number]) =>
    item === "n8n" ||
    (localTemplates &&
      templateModes.some((templateMode) => templateMode === item));

  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    if (choosingTemplate) {
      const card =
        ref.current?.querySelector<HTMLButtonElement>(
          '.template-card[aria-pressed="true"]',
        ) ?? ref.current?.querySelector<HTMLButtonElement>(".template-card");
      card?.focus();
    }
  }, [choosingTemplate]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creatingTemplate.current || !enabled(mode)) return;
    const name = fields.name.trim();
    if (!name) {
      setError("請輸入白板名稱。");
      return;
    }
    const values = {
      width: Number(fields.width) || undefined,
      height: Number(fields.height) || undefined,
      pixelRatio: Number(fields.pixelRatio) || undefined,
    };
    if (mode !== "n8n") {
      const invalid = dimensionFields.find(
        (field) =>
          fields[field.name] !== "" &&
          (!Number.isFinite(Number(fields[field.name])) ||
            Number(fields[field.name]) < Number(field.min)),
      );
      if (invalid) {
        setError(`${invalid.label}須為至少 ${invalid.min} 的數值。`);
        return;
      }
    }
    if (mode === "範本選擇" && !choosingTemplate) {
      setError("");
      setChoosingTemplate(true);
      return;
    }
    const templateId =
      mode === "範本選擇"
        ? selectedId
        : mode === "心智圖" || mode === "流程圖"
          ? directTemplates[mode]
          : undefined;
    const template = boardTemplates.find((item) => item.id === templateId);
    if (mode !== "n8n" && !template) {
      setError("請選擇一個範本。");
      return;
    }
    let instance: ReturnType<typeof instantiateTemplate> | undefined;
    if (template) {
      try {
        instance = instantiateTemplate(template, { x: 0, y: 0 }, values);
      } catch (issue) {
        setError(
          issue instanceof RangeError
            ? issue.message
            : "無法準備範本，請再試一次。",
        );
        return;
      }
      creatingTemplate.current = true;
    }
    const board: Board = {
      id: `board-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
      name,
      owner: "self",
      createdAt: Date.now(),
      ...(projectId ? { projectId } : {}),
      ...values,
    };
    let cancelInitialSnapshot: (() => void) | undefined;
    try {
      board.ownerName = localStorage.getItem(accountNameKey)?.trim() || "我";
      if (template && instance) {
        const fit = instance.frameSize;
        cancelInitialSnapshot = createTemplateBoardSnapshot(
          board.id,
          { nodes: ungroupTemplateNodes(instance.group, instance.nodes), edges: instance.edges, groups: [] },
          { templateId: template.id, ...values, fitBounds: fit && { x: -fit.width / 2, y: -fit.height / 2, ...fit } },
        );
      }
      saveBoard(board);
    } catch {
      try {
        cancelInitialSnapshot?.();
      } catch {
        /* Browser storage can become unavailable. */
      }
      creatingTemplate.current = false;
      setError("無法在此瀏覽器儲存白板，請再試一次。");
      return;
    }
    onCreate(board);
  }

  return (
    <dialog
      ref={ref}
      className="board-dialog"
      aria-labelledby="create-title"
      onCancel={onClose}
    >
      <div className="section-heading">
        <h2 id="create-title">建立新設計</h2>
        <button
          type="button"
          className="icon-control"
          aria-label="關閉"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <form className="board-form" onSubmit={submit}>
        {choosingTemplate ? (
          <TemplateCards
            columns={3}
            selectedId={selectedId}
            onSelect={(item) => {
              setError("");
              setSelectedId(item.id);
            }}
          />
        ) : (
          <>
            <label>
              白板名稱
              <input
                className="field-control"
                name="name"
                required
                maxLength={80}
                value={fields.name}
                onChange={(event) =>
                  setFields({ ...fields, name: event.target.value })
                }
              />
            </label>
            <div className="dimension-grid">
              {dimensionFields.map(({ name, label, min, ...input }) => (
                <label key={name}>
                  {label}
                  <input
                    className="field-control"
                    name={name}
                    type="number"
                    min={min}
                    {...input}
                    value={fields[name]}
                    onChange={(event) =>
                      setFields({ ...fields, [name]: event.target.value })
                    }
                  />
                </label>
              ))}
            </div>
            <p className="notice">
              {mode === "n8n"
                ? "尺寸可留空。n8n 白板採自由畫布，尺寸只記錄在白板資料。"
                : "尺寸可留空。指定尺寸時，範本會等比例置中並保留四周留白。"}
            </p>
            <fieldset>
              <legend>白板模式</legend>
              <div className="mode-grid">
                {modes.map((item) => (
                  <label key={item} className="mode-option">
                    <input
                      type="radio"
                      name="mode"
                      value={item}
                      checked={mode === item}
                      disabled={!enabled(item)}
                      onChange={() => {
                        setError("");
                        setMode(item);
                      }}
                    />
                    {item}
                    {!enabled(item) && <small>尚未開放</small>}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {choosingTemplate ? (
          <div className="template-create-actions">
            <button
              type="button"
              className="template-create-back"
              onClick={() => {
                setChoosingTemplate(false);
                setError("");
              }}
            >
              上一步
            </button>
            <button
              type="submit"
              className="primary-button"
              disabled={!selectedId}
            >
              建立
            </button>
          </div>
        ) : (
          <button type="submit" className="primary-button">
            {mode === "範本選擇" ? "下一步" : "建立"}
          </button>
        )}
      </form>
    </dialog>
  );
}
