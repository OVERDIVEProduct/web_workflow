import { createContext, useMemo, useRef, useState, type DragEvent } from "react";
import { claimInputFieldDrag, INPUT_FIELD_MIME, readInputFieldDrop, type InputFieldDrag, type InputFieldReference, type ScopedField } from "./inputFieldDrag";
import { mappingHint } from "./smartOperandInput";
export type { InputFieldReference } from "./inputFieldDrag";

export type ExpressionPreviewContext = {
  items: unknown;
  sourceNodeRunId?: string | null;
  nodeRuns: Array<{ id: string; nodeId: string; runId?: string; status?: string; outputItemsByPort: Record<string, unknown[]> }>;
  runId?: string;
  workflowId?: string;
};
export type MappingSource = { nodeId: string; outputPort: string; label?: string; directInput?: boolean };

export function useConditionFieldMapping(sourceKey: string, sourceItems: unknown, enabled: boolean,
  previewContext?: ExpressionPreviewContext, source?: MappingSource) {
  const scope = useMemo(() => ({}), [sourceKey, enabled, sourceItems]);
  const [selection, setSelection] = useState<ScopedField>();
  const [drag, setDrag] = useState<ScopedField | null>(null);
  const active = useRef<InputFieldDrag | null>(null);
  const sequence = useRef(0);
  const dragHint = useMemo(() => drag?.scope === scope ? mappingHint(drag.field) : null, [drag, scope]);
  const selectionHint = useMemo(() => selection?.scope === scope ? mappingHint(selection.field, 80) : null, [selection, scope]);
  if (!enabled) return null;
  const end = () => { active.current = null; setDrag(null); };
  return {
    selected: selection?.scope === scope ? selection.field : null,
    sourceItems,
    previewContext,
    source,
    select(field: InputFieldReference) { setSelection({ scope, field }); },
    dragging: drag?.scope === scope,
    dragHint,
    selectionHint,
    start(event: DragEvent, field: InputFieldReference) {
      const token = String(++sequence.current);
      active.current = { scope, field, token };
      event.stopPropagation();
      event.dataTransfer.setData(INPUT_FIELD_MIME, token);
      event.dataTransfer.effectAllowed = "copy";
      setDrag({ scope, field });
    },
    end,
    over(event: DragEvent) {
      claimInputFieldDrag(event, active.current, scope);
    },
    drop(event: DragEvent) {
      // Never accept paths supplied by an external drag or an obsolete input view.
      const current = active.current;
      const field = readInputFieldDrop(event, current, scope);
      if (current?.scope === scope && event.dataTransfer.types.includes(INPUT_FIELD_MIME)) end();
      return field;
    },
  };
}

export const ConditionFieldMapping = createContext<ReturnType<typeof useConditionFieldMapping>>(null);
