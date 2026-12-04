import { useState } from "react";
import type { TemplateGroup, WorkflowEdge, WorkflowNode } from "../types/workflow";

export default function TemplateGroupPanel({ group, nodes, edges, onRename, onUngroup }: {
  group: TemplateGroup;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  onRename: (name: string) => void;
  onUngroup: () => void;
}) {
  const [draft, setDraft] = useState<{ original: string; value: string }>();
  const shapes = nodes.filter(node => node.data.config?.kind === "shape").length;
  const text = nodes.filter(node => node.data.config?.kind === "text").length;
  return (
    <aside className="editor-tool-panel annotation-panel template-group-panel" aria-label="群組設定">
      <h2>群組設定</h2>
      <label>
        群組名稱
        <input
          type="text"
          value={draft?.value ?? group.name}
          onChange={event => setDraft({ original: draft?.original ?? group.name, value: event.currentTarget.value })}
          onBlur={() => {
            const name = draft?.value.trim();
            if (name && name !== draft?.original && name !== group.name) onRename(name);
            setDraft(undefined);
          }}
          onKeyDown={event => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </label>
      <dl>
        <div><dt>圖形</dt><dd>{shapes}</dd></div>
        <div><dt>文字</dt><dd>{text}</dd></div>
        <div><dt>便利貼</dt><dd>{nodes.length - shapes - text}</dd></div>
        <div><dt>連接線</dt><dd>{edges.length}</dd></div>
      </dl>
      <button type="button" className="primary-button" onClick={onUngroup}>解除群組</button>
      <p>解除後可個別編輯物件與連接線。</p>
    </aside>
  );
}
