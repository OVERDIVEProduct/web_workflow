import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConditionFieldMapping } from './conditionFieldMapping';
import type { InputFieldReference } from './inputFieldDrag';
import { mapParameter, type MappingTargetKind, type MappedValue } from './parameterMapping';
import { usePreferences } from '../../../preferences/preferences';
import { t, type TranslationKey } from '../../../preferences/translations';
const mappingErrorKeys: Record<string, TranslationKey> = {"請從實際 INPUT 或直接連入的上游端口拖曳 Key；此參數不是 Expression。":"mappingErrKey","Split Out 需要陣列欄位。":"mappingErrArray","欄位路徑無效。":"mappingErrPath","名稱須為有效的文字。":"mappingErrName","請拖曳非負整數 Value；Limit 的筆數是整批固定值。":"mappingErrCount","無效或不支援的 Expression 路徑。":"mappingErrExpression","資料不是有效 JSON 值。":"mappingErrJson","URL 需要文字值。":"mappingErrUrl"};
const signature = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => typeof item === 'symbol' ? String(item) : item);

/** Common drop/click target. History is field-local and stores the mode with the value. */
export default function MappingTarget<T>({ label, kind, value, onChange, fromMapping, clearValue, children }: {
  label: string; kind: MappingTargetKind; value: T; onChange: (next: T) => void;
  fromMapping: (mapped: MappedValue) => T; clearValue?: () => T; children: ReactNode;
}) {
  const { language } = usePreferences();
  const mapping = useContext(ConditionFieldMapping);
  const [error, setError] = useState('');
  const [past, setPast] = useState<T[]>([]);
  const [future, setFuture] = useState<T[]>([]);
  const valueKey = signature(value);
  const expected = useRef(valueKey);
  // Manual edits or an external config change start a new history. Never undo into a different field value.
  useEffect(() => {
    if (expected.current !== valueKey) { expected.current = valueKey; setPast([]); setFuture([]); setError(''); }
  }, [valueKey]);
  const commit = (next: T) => {
    setError('');
    if (signature(next) === valueKey) return;
    expected.current = signature(next); setPast(old => [...old.slice(-49), value]); setFuture([]); onChange(next);
  };
  const apply = (reference: InputFieldReference) => {
    const result = mapParameter(reference, kind);
    if (!result.ok) { setError(result.error); return; }
    commit(fromMapping(result.mapped));
  };
  const undo = () => { if (!past.length) return; const next=past.at(-1)!; expected.current=signature(next); setFuture(old => [value, ...old]); setPast(old => old.slice(0,-1)); onChange(next); setError(''); };
  const redo = () => { if (!future.length) return; const next=future[0]; expected.current=signature(next); setPast(old => [...old, value]); setFuture(old => old.slice(1)); onChange(next); setError(''); };
  return <div className="nce-parameter-mapping" data-field-drop={mapping?.dragging || undefined}
    onDragEnterCapture={mapping?.over} onDragOverCapture={mapping?.over}
    onDropCapture={mapping ? event => { const field = mapping.drop(event); if (field) apply(field); } : undefined}>
    <div className="nce-parameter-target">{children}
      <span className="nce-condition-drop-surface" aria-hidden={!mapping?.dragging}>{mapping?.dragHint && <span>{label}：{mapping.dragHint}</span>}</span>
    </div>
    {(mapping?.selected || past.length > 0 || future.length > 0 || clearValue) && <div className="nce-parameter-actions">
      {mapping?.selected && <button type="button" onClick={() => mapping.selected && apply(mapping.selected)} aria-label={`${language === 'zh-TW' ? '套用選取欄位至' : 'Apply selected field to '}${label}`}>{language === 'zh-TW' ? '套用選取欄位' : 'Apply selected field'}</button>}
      {clearValue && <button type="button" onClick={()=>commit(clearValue())} aria-label={`${t(language, 'workflowClear')}${label}`}>{t(language, 'workflowClear')}</button>}
      {past.length > 0 && <button type="button" onClick={undo} aria-label={`${language === 'zh-TW' ? '復原' : 'Undo '}${label}${language === 'zh-TW' ? '映射' : ' mapping'}`}>{t(language, "editorUndo")}</button>}
      {future.length > 0 && <button type="button" onClick={redo} aria-label={`${language === 'zh-TW' ? '重做' : 'Redo '}${label}${language === 'zh-TW' ? '映射' : ' mapping'}`}>{t(language, "editorRedo")}</button>}
    </div>}
    {error && <small className="nce-error" role="alert">{mappingErrorKeys[error] ? t(language, mappingErrorKeys[error]) : error}</small>}
  </div>;
}
