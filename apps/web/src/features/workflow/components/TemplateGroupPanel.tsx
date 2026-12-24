import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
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
  const { language } = usePreferences();
  const [draft, setDraft] = useState<{ original: string; value: string }>();
  const composing = useRef(false);
  function commitName() {
    if (composing.current) {
      window.alert(t(language, "editorFinishTypingTheGroupName"));
      return false;
    }
    if (!draft) return true;
    const name = draft.value.trim();
    if (!name || (name !== draft.original && !onRename(name, draft.original))) {
      window.alert(name ? t(language, "editorGroupEditConflict") : t(language, "editorEnterAGroupName"));
      return false;
    }
    setDraft(undefined);
    return true;
  }
  useImperativeHandle(beforeLock, () => commitName);
  const shapes = nodes.filter(node => node.data.config?.kind === "shape").length;
  const text = nodes.filter(node => node.data.config?.kind === "text").length;
  return (
    <aside className="editor-tool-panel annotation-panel template-group-panel" aria-label={t(language, "editorGroupSettings")}>
      <h2>{t(language, "editorGroupSettings")}</h2>
      <label>
        {t(language, "editorGroupName")}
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
        <div><dt>{t(language, "shape")}</dt><dd>{shapes}</dd></div>
        <div><dt>{t(language, "text")}</dt><dd>{text}</dd></div>
        <div><dt>{t(language, "boardModeStickyNotes")}</dt><dd>{nodes.length - shapes - text}</dd></div>
        <div><dt>{t(language, "editorConnections")}</dt><dd>{edges.length}</dd></div>
      </dl>
      <button type="button" className="primary-button" disabled={readOnly} onClick={onUngroup}>{t(language, "editorUngroup")}</button>
      <p>{t(language, "editorUngroupHint")}</p>
    </aside>
  );
}
