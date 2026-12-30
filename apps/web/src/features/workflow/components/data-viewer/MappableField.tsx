import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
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
  const { language } = usePreferences();
  const mapping = useContext(ConditionFieldMapping);
  if (!mapping || !reference) return <>{children}</>;
  const getField = () => mappingReference(reference(), mapping.source);
  const field = getField();
  const isIndex = !field.valueSource && typeof field.segments.at(-1) === "number";
  return <button type="button" className="dv-field-key" aria-label={t(language, field.valueSource ? "mappingSelectValue" : "mappingSelectField", { name })}
    data-mapping-source={field.valueSource ? "value" : "key"}
    data-mapping-index={isIndex ? "true" : undefined}
    title={field.valueSource ? t(language, "mappingValueHint") : t(language, "mappingFieldHint", { kind: isIndex ? "Index" : "Key", path: formatFieldExpression(field.segments, field.source) })}
    draggable onClick={() => mapping.select(getField())}
    onDragStart={event => mapping.start(event, getField())}
    onDragEnd={mapping.end}><GripVertical className="dv-mapping-grip" size={11} aria-hidden="true" focusable="false"/>{children}</button>;
}
