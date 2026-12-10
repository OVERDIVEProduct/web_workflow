import { mappingReference } from "../../nodes/shared/inputFieldDrag";
import { GripVertical } from "lucide-react";
import { useContext, type ReactNode } from 'react';
import { ConditionFieldMapping, type InputFieldReference } from '../../nodes/shared/conditionFieldMapping';
import { formatFieldExpression } from '../../nodes/shared/conditionInput';

/** Shared drag source for Schema, Table and JSON. No drag sources in output views. */
export default function MappableField({ name, reference, children }: {
  name: string;
  reference?: () => InputFieldReference;
  children: ReactNode;
}) {
  const mapping = useContext(ConditionFieldMapping);
  if (!mapping || !reference) return <>{children}</>;
  const getField = () => mappingReference(reference(), mapping.source);
  const field = getField();
  const isIndex = !field.valueSource && typeof field.segments.at(-1) === "number";
  return <button type="button" className="dv-field-key" aria-label={`${field.valueSource ? "選取值" : "選取欄位"} ${name}`}
    data-mapping-source={field.valueSource ? "value" : "key"}
    data-mapping-index={isIndex ? "true" : undefined}
    title={field.valueSource ? "Value → Fixed：拖曳固定資料值，或選取後套用" : `${isIndex ? "Index" : "Key"} → Expression／欄位路徑：${formatFieldExpression(field.segments, field.source)}，拖曳或選取後套用`}
    draggable onClick={() => mapping.select(getField())}
    onDragStart={event => mapping.start(event, getField())}
    onDragEnd={mapping.end}><GripVertical className="dv-mapping-grip" size={11} aria-hidden="true" focusable="false"/>{children}</button>;
}
