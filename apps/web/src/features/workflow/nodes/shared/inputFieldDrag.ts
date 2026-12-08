export type InputFieldReference = {
  segments: (string | number)[];
  types: string[];
  /** Set only when the viewer is browsing an upstream node output. */
  source?: { nodeId: string; outputPort: string; label?: string; directInput?: boolean };
  /** Absent for a Key (dynamic path). Present for a Value, including 0, false and null. */
  valueSource?: { value: unknown };
};
export type ScopedField = { scope: object; field: InputFieldReference };
export type InputFieldDrag = ScopedField & { token: string };
export const INPUT_FIELD_MIME = "application/x-overdrive-condition-field";

export function canDropInputField(active: InputFieldDrag | null, scope: object, types: readonly string[]) {
  return active?.scope === scope && types.includes(INPUT_FIELD_MIME);
}

export function resolveInputFieldDrop(active: InputFieldDrag | null, scope: object, token: string) {
  return active?.scope === scope && token !== "" && token === active.token ? active.field : null;
}

/** Capture a recognized native mapping event before text controls handle it. */
export type MappingDragEvent = {
  dataTransfer: Pick<DataTransfer, 'types' | 'getData' | 'dropEffect'>;
  preventDefault(): void;
  stopPropagation(): void;
};
export function claimInputFieldDrag(event: MappingDragEvent, active: InputFieldDrag | null, scope: object): boolean {
  if (!canDropInputField(active, scope, event.dataTransfer.types)) return false;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = 'copy';
  return true;
}
export function readInputFieldDrop(event: MappingDragEvent, active: InputFieldDrag | null, scope: object): InputFieldReference | null {
  if (!claimInputFieldDrag(event, active, scope)) return null;
  return resolveInputFieldDrop(active, scope, event.dataTransfer.getData(INPUT_FIELD_MIME));
}

/** Key / index carries a dynamic path; Value always keeps its literal payload. */
export function mappingReference(reference: InputFieldReference, source?: InputFieldReference['source']): InputFieldReference {
  const { valueSource, ...path } = reference;
  if (valueSource) return reference;
  return { ...path, ...(source ? {source} : {}) };
}
