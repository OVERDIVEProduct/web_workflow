import { useImperativeHandle, useRef, useState, type Ref } from "react";
import type { TemplateGroup, WorkflowEdge, WorkflowNode } from "../types/workflow";

export default function TemplateGroupPanel({ beforeLock, group, nodes, edges, readOnly, onRename, onUngroup }: {
  readOnly?: boolean;
  group: TemplateGroup;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  beforeLock: Ref<() => boolean>;
  onRename: (name: string, expected: string) => boolean;
  onUngroup: () => void;
}) {
  const [draft, setDraft] = useState<{ original: string; value: string }>();
  const composing = useRef(false);
  function commitName() {
    if (composing.current) {
      window.alert("請完成群組名稱組字。");
      return false;
    }
    if (!draft) return true;
    const name = draft.value.trim();
    if (!name || (name !== draft.original && !onRename(name, draft.original))) {
      window.alert(name ? "群組已變更或無法編輯，請複製名稱並確認最新資料。" : "群組名稱不可空白。");
      return false;
    }
    setDraft(undefined);
    return true;
  }
  useImperativeHandle(beforeLock, () => commitName);
  const shapes = nodes.filter(node => node.data.config?.kind === "shape").length;
  const text = nodes.filter(node => node.data.config?.kind === "text").length;
  return (
    <aside className="editor-tool-panel annotation-panel template-group-panel" aria-label="群組設定">
      <h2>群組設定</h2>
      <label>
        群組名稱
        <input
          readOnly={readOnly}
          type="text"
          value={draft?.value ?? group.name}
          onChange={event => setDraft({ original: draft?.original ?? group.name, value: event.currentTarget.value })}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onBlur={commitName}
          onKeyDown={event => {
            if (event.key === "Escape") setDraft(undefined);
            if (!composing.current && event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </label>
      <dl>
        <div><dt>圖形</dt><dd>{shapes}</dd></div>
        <div><dt>文字</dt><dd>{text}</dd></div>
        <div><dt>便利貼</dt><dd>{nodes.length - shapes - text}</dd></div>
        <div><dt>連接線</dt><dd>{edges.length}</dd></div>
      </dl>
      <button type="button" className="primary-button" disabled={readOnly} onClick={onUngroup}>解除群組</button>
      <p>解除後可個別編輯物件與連接線。</p>
    </aside>
  );
}
