import { getBoardSession, boardPrincipal, type BoardSession } from "../../features/workflow/api/anonymousSession";
import TemplateUnlockDialog from '../../features/payments/TemplateUnlockDialog';
import { useTemplateAccess } from '../../features/payments/useTemplateAccess';
import { paidTemplate } from '../../../../../packages/shared/src/templateAccess.js';
import { useEffect, useRef, useState, type FormEvent } from "react";
import { saveBoard, type Board } from "../../features/workflow/boards";
import { boardTemplates } from "../../features/workflow/templates/catalog";
import { instantiateTemplate, ungroupTemplateNodes } from "../../features/workflow/templates/instantiate";
import { TemplateCards } from "../../features/workflow/templates/TemplateCards";
import { createBoardOnServer } from "../../features/workflow/api/workflowApi";
import { accountNameKey } from "../../features/profile/api/registrationApi";
import { usePreferences } from "../../features/preferences/preferences";
import { t } from "../../features/preferences/translations";
import "../../features/workflow/components/editorChrome.css";

const modes = ["n8n", "白板", "心智圖", "流程圖", "便利貼", "範本選擇"] as const;
const templateModes = ["心智圖", "流程圖", "範本選擇"] as const;
const directTemplates = { 心智圖: "mind-map", 流程圖: "flowchart" };
const dimensionFields = [
  { name: "height", label: "boardHeight", min: "1" },
  { name: "width", label: "boardWidth", min: "1" },
  { name: "pixelRatio", label: "pixels", min: "0.01", step: "any" },
] as const;
const modeKeys = { n8n: undefined, "白板": "boardModeWhiteboard", "心智圖": "boardModeMindMap", "流程圖": "boardModeFlowchart", "便利貼": "boardModeStickyNotes", "範本選擇": "boardModeTemplate" } as const;

export default function CreateBoardDialog({
  onClose,
  onCreate,
  projectId,
}: {
  onClose: () => void;
  onCreate: (board: Board) => void;
  projectId?: string;
}) {
  const { language } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const templateAccess = useTemplateAccess();
  const [unlockTemplateId, setUnlockTemplateId] = useState<string>();
  const creatingTemplate = useRef(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [session, setSession] = useState<BoardSession>();
  const canServer = Boolean(boardPrincipal(session) && session?.canCreateServer || session?.devAvailable);
  const canProject = Boolean(session?.devAvailable || (session?.canCreateServer && (session.projectCreateAvailable ?? !session.personal)));
  useEffect(() => { let active = true; void getBoardSession().then(value => { if (active) setSession(value); }).catch(() => {}); return () => { active = false; }; }, []);
  const [mode, setMode] = useState<(typeof modes)[number]>("n8n");
  const [fields, setFields] = useState({
    name: "",
    height: "",
    width: "",
    pixelRatio: "",
  });
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const localTemplates = true;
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || creatingTemplate.current || saving || !enabled(mode)) return;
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
    {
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
    if (template && paidTemplate(template.id) && !templateAccess.unlocked.includes(template.id)) {
      setUnlockTemplateId(template.id); return;
    }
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
    }
    const graph = template && instance
      ? { nodes: ungroupTemplateNodes(instance.group, instance.nodes), edges: instance.edges, groups: [] }
      : { nodes: [], edges: [], groups: [] };
    submitting.current = true;
    creatingTemplate.current = Boolean(template);
    setSaving(true);
    setError("");
    try {
      if (projectId && !canProject) throw Error("目前無法確認正式專案建立能力；請確認登入及伺服器狀態。");
      if (!canServer) throw Error("請先登入正式會員，並確認伺服器連線。未建立任何本機白板。");
      const result = await createBoardOnServer({ projectId, name, metadata: { settings: values, creationMode: mode }, graph });
      const board: Board = {
        id: result.boardId,
        name,
        owner: "self",
        ownerName: result.board?.project_id == null
          ? "共用開發白板"
          : localStorage.getItem(accountNameKey)?.trim() || "我",
        createdAt: Date.now(),
        projectId: result.board?.project_id ?? undefined,
        storage: "server",
        isMine: true, isDirectShare: false, canMove: !projectId,
        ...values,
      };
      saveBoard(board);
      onCreate(board);
    } catch (issue) {
      creatingTemplate.current = false;
      setError(issue instanceof Error ? issue.message : "伺服器未確認建立白板；沒有建立本機已儲存狀態。請稍後重試。");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className="board-dialog"
      aria-labelledby="create-title"
      onCancel={event => { event.preventDefault(); if (!submitting.current) onClose(); }}
    >
      <div className="section-heading">
        <h2 id="create-title">{t(language, "createBoardDialogTitle")}</h2>
        <button
          type="button"
          className="icon-control"
          aria-label="關閉"
          onClick={onClose}
          disabled={saving}
        >
          ×
        </button>
      </div>
      <form className="board-form" onSubmit={submit}>
        {choosingTemplate ? (
          <TemplateCards
            columns={3}
            selectedId={selectedId}
            unlocked={templateAccess.unlocked}
            checking={templateAccess.status === 'loading'}
            onSelect={(item) => {
              if (paidTemplate(item.id) && !templateAccess.unlocked.includes(item.id)) { setUnlockTemplateId(item.id); return; }
              setError("");
              setSelectedId(item.id);
            }}
          />
        ) : (
          <>
            <label>
              {t(language, "boardName")}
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
                  {t(language, label)}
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
              {t(language, mode === "n8n" ? "boardDimensionsN8n" : "boardDimensionsTemplate")}
            </p>
            <fieldset>
              <legend>{t(language, "boardMode")}</legend>
              <div className="mode-grid">
                {modes.map((item) => (
                  <label key={item} className="mode-option" data-tour={item === "範本選擇" ? "templates" : undefined}>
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
                    {modeKeys[item] ? t(language, modeKeys[item]!) : item}
                    {!enabled(item) && <small>— {t(language, "comingSoon")}</small>}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
        {!canServer && <p className="notice">請先登入並確認伺服器連線，才能建立白板。</p>}
        {projectId && <p className="notice">{canProject ? "正式專案歸屬仍由伺服器授權決定；匿名開發模式建立的白板不屬於正式專案。" : "目前無法確認正式專案建立能力；不會以本機白板冒充正式專案。"}</p>}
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
              {t(language, "boardTemplateBack")}
            </button>
            <button
              type="submit"
              className="primary-button"
              disabled={!selectedId || saving || !canServer}
            >
              {saving ? t(language, "boardSaving") : t(language, "boardCreate")}
            </button>
          </div>
        ) : (
          <button type="submit" className="primary-button" disabled={saving || !canServer}>
            {saving ? t(language, "boardSaving") : mode === "範本選擇" ? t(language, "boardTemplateNext") : t(language, "boardCreate")}
          </button>
        )}
      </form>
      {unlockTemplateId && <TemplateUnlockDialog key={unlockTemplateId} templateId={unlockTemplateId}
        access={templateAccess} onClose={() => setUnlockTemplateId(undefined)} />}
    </dialog>
  );
}
