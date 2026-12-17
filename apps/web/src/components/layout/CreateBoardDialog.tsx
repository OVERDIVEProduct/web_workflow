import { getBoardSession, type BoardSession } from "../../features/workflow/api/anonymousSession";
import TemplateUnlockDialog from '../../features/payments/TemplateUnlockDialog';
import { useTemplateAccess } from '../../features/payments/useTemplateAccess';
import { paidTemplate } from '../../../../../packages/shared/src/templateAccess.js';
import { useEffect, useRef, useState, type FormEvent } from "react";
import { saveBoard, createLocalBoard, type Board } from "../../features/workflow/boards";
import { boardTemplates } from "../../features/workflow/templates/catalog";
import { instantiateTemplate, ungroupTemplateNodes } from "../../features/workflow/templates/instantiate";
import { TemplateCards } from "../../features/workflow/templates/TemplateCards";
import { createBoardOnServer } from "../../features/workflow/api/workflowApi";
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
  const templateAccess = useTemplateAccess();
  const [unlockTemplateId, setUnlockTemplateId] = useState<string>();
  const creatingTemplate = useRef(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [storage, setStorage] = useState<"server" | "local">("local");
  const [session, setSession] = useState<BoardSession>();
  const canServer = Boolean(session?.canCreateServer || session?.devAvailable);
  const canProject = Boolean(session?.devAvailable || (session?.canCreateServer && !session?.personal));
  useEffect(() => { let active = true; void getBoardSession().then(value => { if (active) { setSession(value); if (value.canCreateServer || value.devAvailable) setStorage("server"); } }).catch(() => {}); return () => { active = false; }; }, []);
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
      if (projectId && !canProject) throw Error("正式專案建立權限尚未整合；可返回白板清單建立個人或本機白板。");
      if (!projectId && (storage === "local" || !canServer)) {
        const id = "local-" + crypto.randomUUID();
        const board: Board = { id, name, owner: "self", storage: "local", createdAt: Date.now(), ...values };
        await createLocalBoard(board, { id, ...graph });
        onCreate(board);
        return;
      }
      const result = await createBoardOnServer({ projectId, name, metadata: { settings: values }, graph });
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
        <h2 id="create-title">建立新設計</h2>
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
        {!choosingTemplate && !projectId && <fieldset disabled={saving}>
          <legend>儲存位置</legend>
          <label><input type="radio" name="storage" disabled={!canServer} checked={storage === "server" && canServer} onChange={() => setStorage("server")} /> 伺服器共用白板（MySQL）</label>
          <label><input type="radio" name="storage" checked={storage === "local" || !canServer} onChange={() => setStorage("local")} /> 本機草稿（不與其他裝置同步）</label>
        </fieldset>}
        {!projectId && !canServer && <p className="notice">未確認會員身分時只能建立本機白板。正式訪客須透過邀請連結加入。</p>}
        {projectId && <p className="notice">{canProject ? "正式專案歸屬仍由伺服器授權決定；匿名開發模式建立的白板不屬於正式專案。" : "正式專案建立權限尚未整合；不會以本機白板冒充正式專案。"}</p>}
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
              disabled={!selectedId || saving}
            >
              {saving ? "儲存中…" : "建立"}
            </button>
          </div>
        ) : (
          <button type="submit" className="primary-button" disabled={saving}>
            {saving ? "儲存中…" : mode === "範本選擇" ? "下一步" : "建立"}
          </button>
        )}
      </form>
      {unlockTemplateId && <TemplateUnlockDialog key={unlockTemplateId} templateId={unlockTemplateId}
        access={templateAccess} onClose={() => setUnlockTemplateId(undefined)} />}
    </dialog>
  );
}
