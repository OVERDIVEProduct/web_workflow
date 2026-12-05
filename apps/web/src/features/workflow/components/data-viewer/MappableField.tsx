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
  const getField = () => {
    const rawField = reference();
    return rawField.valueSource || !mapping.source ? rawField : { ...rawField, source: mapping.source };
  };
  const field = getField();
  return <button type="button" className="dv-field-key" aria-label={`${field.valueSource ? "選取值" : "選取欄位"} ${name}`}
    data-mapping-source={field.valueSource ? "value" : "key"}
    title={field.valueSource ? "Value → Fixed：拖曳固定資料值，或選取後套用" : `Key → Expression：${formatFieldExpression(field.segments, field.source)}，拖曳或選取後套用`}
    draggable onClick={() => mapping.select(getField())}
    onDragStart={event => mapping.start(event, getField())}
    onDragEnd={mapping.end}>{children}</button>;
}
