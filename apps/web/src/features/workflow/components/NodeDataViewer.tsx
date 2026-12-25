import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import Checkbox from '../../../components/ui/Checkbox';
import DataValue, { Highlight } from './data-viewer/DataValue';
import { buildSchema, displayItems, displayValue, getFields, isContainer, pageInfo, readField, searchItems, typeName, type SchemaField, type ViewerItem } from './data-viewer/dataViewerUtils';
import { ConditionFieldMapping, type InputFieldReference } from '../nodes/shared/conditionFieldMapping';
import { measureColumns, fitColumns } from './data-viewer/columnSizing';
import './data-viewer/dataViewer.css';
import './nodeInputStates.css';
import { jsonMappingTokens } from './data-viewer/jsonMapping';
import MappableField from './data-viewer/MappableField';
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';
export type { ViewerItem } from './data-viewer/dataViewerUtils';
type View = 'JSON' | 'Table' | 'Schema';

function FieldKey({ name, query, reference }: { name: string; query: string; reference?: () => InputFieldReference }) {
  return <MappableField name={name} reference={reference}><Highlight value={name} query={query}/></MappableField>;
}

function SchemaRow({ field, query, depth = 0, onCopy, parentPath }: {
  field: SchemaField;
  query: string;
  depth?: number;
  onCopy: (value: unknown) => void;
  parentPath?: InputFieldReference["segments"];
}) {
  const [open, setOpen] = useState(depth < 2);
  const segments = parentPath && [...parentPath, field.index ?? field.name];
  return <div className="dv-schema-branch">
    <div className="dv-schema-row">
      {field.children.length > 0 && <button type="button" className="dv-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button>}
      <span className="dv-schema-label">
        <span className="dv-schema-name"><FieldKey name={field.name} query={query}
          reference={segments ? () => ({ segments, types: field.types }) : undefined}/></span>
        <span className="dv-schema-divider" aria-hidden="true" />
        <span className="dv-type">{field.types.join(' | ')}</span>
      </span>
      {(!isContainer(field.example) || !!segments) && <span className="dv-example"><FieldKey name={isContainer(field.example) ? (Array.isArray(field.example) ? `Array (${field.example.length})` : `Object (${Object.keys(field.example).length})`) : displayValue(field.example)} query={query} reference={segments && field.example !== undefined ? () => ({ segments, types: field.types, valueSource: { value: field.example } }) : undefined}/></span>}
      <button type="button" className="dv-copy" onClick={() => onCopy(field.example)}>複製</button>
    </div>
    {open && field.children.length > 0 && <div className="dv-children">{field.children.map(child => <SchemaRow
      key={child.index === undefined ? `key:${child.name}` : `index:${child.index}`} field={child}
      query={query} depth={depth + 1} onCopy={onCopy} parentPath={segments}/>)}</div>}
  </div>;
}

function JsonView({ items, query, mappingEnabled }: { items: ViewerItem[]; query: string; mappingEnabled: boolean }) {
  const json = JSON.stringify(displayItems(items), null, 2);
  if (json.length > 150_000) return <>{mappingEnabled && <small className="ns-limit">JSON 過大時使用純文字顯示；請減少每頁筆數或切換 Schema／Table 映射。</small>}<pre className="ns-json dv-json">{json}</pre></>;
  if (mappingEnabled) return <pre className="ns-json dv-json">{jsonMappingTokens(items).map((token, index) =>
    <span key={index} className={token.indexLabel ? "dv-json-index" : token.kind ? `dv-json-${token.kind}` : undefined}>
      {token.indexLabel && token.reference ? <MappableField name={token.indexLabel} reference={() => token.reference!}><span className="dv-json-index-label" data-index-label={token.indexLabel} aria-hidden="true"/></MappableField> : token.reference ? <FieldKey name={token.text} query={query} reference={() => token.reference!}/> : <Highlight value={token.text} query={query}/>}
    </span>)}</pre>;
  const tokens = json.split(/("(?:\\.|[^"\\])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g);
  return <pre className="ns-json dv-json">{tokens.map((token, index) => {
    const kind = index % 2 === 0 ? '' : token.startsWith('"') ? token.endsWith(':') ? 'key' : 'string' : /^(true|false|null)$/.test(token) ? 'literal' : 'number';
    return <span key={index} className={kind ? `dv-json-${kind}` : undefined}><Highlight value={token} query={query}/></span>;
  })}</pre>;
}

function loadPrefs(key: string): { density: string; widths: Record<string,number>; view: View; pageSize: number } {
  try { const v = JSON.parse(localStorage.getItem(key) || '{}'); return {view: ['Schema','Table','JSON'].includes(v.view)?v.view:'Table',pageSize:[10,25,50,100].includes(v.pageSize)?v.pageSize:25,density: ['compact','normal','comfortable'].includes(v.density)?v.density:'compact',widths:Object.fromEntries(Object.entries(v.widths || {}).filter(([,w])=>typeof w==='number'&&Number.isFinite(w)&&w>=48&&w<=900)) as Record<string,number>}; } catch { return {density:'compact',widths:{},view:'Table',pageSize:25}; }
}
export default function NodeDataViewer({ items, emptyText, preferenceKey = 'default', allowFieldMapping = false }: {
  items: ViewerItem[] | null;
  emptyText: string;
  preferenceKey?: string;
  allowFieldMapping?: boolean;
}) {
  const { language } = usePreferences();
  const mapping = useContext(ConditionFieldMapping);
  const mappingEnabled = allowFieldMapping && !!mapping;
  const prefKey = `overdrive.dv31.${preferenceKey}`;
  const [view, setView] = useState<View>(()=>loadPrefs(prefKey).view);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(()=>loadPrefs(prefKey).pageSize);
  const [query, setQuery] = useState('');
  const [widths, setWidths] = useState<Record<string, number>>(()=>loadPrefs(prefKey).widths);
  const [density, setDensity] = useState(()=>loadPrefs(prefKey).density);
  const [hidden, setHidden] = useState<string[]>([]);
  const [settings, setSettings] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const pageInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [available, setAvailable] = useState(0);
  useEffect(()=>{ const el=root.current; if(!el)return; const update=()=>setAvailable(Math.max(0,el.clientWidth-16)); update(); const observer=new ResizeObserver(update); observer.observe(el); return ()=>observer.disconnect(); },[]);
  useEffect(()=>{try {localStorage.setItem(prefKey,JSON.stringify({density,widths,view,pageSize}));}catch{/* preferences are optional */}},[prefKey,density,widths,view,pageSize]);
  const [columnLimit, setColumnLimit] = useState(40);
  const [feedback, setFeedback] = useState('');
  const fields = useMemo(() => getFields(items ?? []), [items]);
  const filtered = useMemo(() => searchItems(items ?? [], query), [items, query]);
  const info = useMemo(() => pageInfo(filtered.length, pageSize, page), [filtered.length, pageSize, page]);
  const rows = useMemo(() => filtered.slice(info.start, info.end), [filtered, info.start, info.end]);
  useEffect(() => {
    if (pageInput.current) pageInput.current.value = String(info.current + 1);
    const content = root.current?.querySelector('.dv-json, .dv-table, .dv-schema');
    if (content) content.scrollTop = 0;
    setFeedback('');
  }, [info.current, pageSize, view, query]);
  const schema = useMemo(() => view === 'Schema'
    ? buildSchema(filtered.slice(0, 200).map(item => item.json), 0, mappingEnabled)
    : [], [filtered, view, mappingEnabled]);
  const columns = useMemo(()=>fields.filter(f=>!hidden.includes(f)).slice(0,columnLimit),[fields,hidden,columnLimit]);
  const sizes = useMemo(()=>measureColumns(columns,items??[],mappingEnabled),[columns,items,mappingEnabled]);
  const fitted = useMemo(() => fitColumns(sizes,available,widths), [sizes,available,widths]);
  const columnWidth = (f:string) => fitted[columns.indexOf(f)] ?? 100;
  const resetWidth = (f:string) => setWidths(old=>Object.fromEntries(Object.entries(old).filter(([k])=>k!==f)));
  async function copy(value: unknown) {
    try {
      await navigator.clipboard.writeText(typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? 'undefined');
      setFeedback(t(language, 'resultCopied'));
    } catch { setFeedback(t(language, 'resultCopyFailed')); }
  }
  return <div ref={root} className={`ns-viewer dv-viewer dv-${density}`}>
    <div className="ns-viewtabs">
      {(['Schema', 'Table', 'JSON'] as View[]).map(v => <button type="button" key={v} className={view === v ? 'active' : ''} aria-pressed={view === v} onClick={() => setView(v)}>{v}</button>)}
      <span>{items === null ? t(language, 'noResultData') : `${items.length} ${items.length === 1 ? 'item' : 'items'}`}</span>
    </div>
    {mappingEnabled && !!items?.length && <div className="dv-mapping-guide">
      <div className="dv-mapping-legend"><span className="dv-map-path">欄位名稱／索引 → Expression／路徑</span><span className="dv-map-value">數值／內容 → Fixed</span></div>
      <p className="ns-limit" role="status">{mapping?.dragging ? `拖曳中：${mapping.dragHint}` : mapping?.selected ? `已選取 ${mapping.selectionHint}。可在支援的參數欄位套用。` : "直接拖曳至參數欄位，或點選後套用；特殊參數依欄位規格驗證。"}</p>
      {view === "JSON" && <small>陣列索引標籤僅供映射，不屬於原始 JSON；使用「複製 JSON」取得原始資料。</small>}
    </div>}
    {items && items.length > 0 && <div className="dv-tools">
      <input ref={searchInput} className="nce-field-control" type="search" aria-label={t(language, 'searchRunData')} placeholder={t(language, 'searchDataHint')} value={query} onChange={e => {setQuery(e.target.value); setPage(0);}}/>
      {query && <button type="button" onClick={() => {setQuery(''); setPage(0); searchInput.current?.focus();}}>{t(language, 'clearDataSearch')}</button>}
      <button type="button" disabled={!filtered.length} title={t(language, 'copyAllMatches')} onClick={() => void copy(displayItems(filtered))}>{t(language, 'copyDataJson')}</button>
      {view !== 'Schema' && info.pages > 1 && <button type="button" onClick={() => void copy(displayItems(rows))}>{t(language, 'copyResultPage')}</button>}
      <button type="button" aria-expanded={settings} onClick={()=>setSettings(v=>!v)}>{t(language, 'resultColumns')}</button>
      {feedback && <span role="status" className="dv-feedback">{feedback}</span>}
      {query.trim() && <span>{t(language, 'resultMatches', { count: filtered.length, total: items.length })}</span>}
    </div>}
    {settings && <div className="dv-settings"><label>列高 <select className="nce-field-control" value={density} onChange={e=>setDensity(e.target.value)}><option value="compact">緊湊</option><option value="normal">標準</option><option value="comfortable">寬鬆</option></select></label><button type="button" className="dv-settings-action" onClick={()=>setWidths({})}>重設欄寬</button><button type="button" className="dv-settings-action" onClick={()=>setHidden([])}>顯示全部欄位</button><div className="dv-field-settings">{fields.map(f=><label key={f}><Checkbox checked={!hidden.includes(f)} onChange={e=>setHidden(old=>e.target.checked?old.filter(k=>k!==f):[...old,f])}/>{f}</label>)}</div></div>}
    {!items ? <p className="ns-empty">{emptyText}</p> : !items.length ? <p className="ns-empty">{t(language, 'emptyResult')}</p> : !filtered.length ? <p className="ns-empty">{t(language, 'noResultMatches')}</p> : <>
      {view === 'JSON' && <JsonView items={rows} query={query} mappingEnabled={mappingEnabled}/>}
      {view === 'Table' && <div className="ns-table-scroll dv-table" key={`${info.current}:${query}:${pageSize}`}>
        <table style={{width:columns.length?fitted.reduce((a,b)=>a+b,0):available}}><colgroup>{columns.map(f=><col key={f} style={{width:columnWidth(f)}}/>)}</colgroup><thead><tr>{columns.length ? columns.map(f => <th key={f} >
          <FieldKey name={f} query={query} reference={mappingEnabled ? () => ({
            segments: [f],
            types: [...new Set(rows.filter(item => Object.hasOwn(item.json, f))
              .map(item => typeName(readField(item, f))))],
          }) : undefined}/>
          <span className="dv-resize" role="separator" aria-label={`調整 ${f} 欄寬`} aria-orientation="vertical" tabIndex={0} onDoubleClick={()=>resetWidth(f)} onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault(); setWidths(old => ({...old, [f]: Math.max(48, Math.min(900, columnWidth(f) + (e.key === 'ArrowRight' ? 20 : -20)))}));
          }} onPointerDown={e => {
            const el = e.currentTarget; el.setPointerCapture(e.pointerId); const x = e.clientX; const initial = columnWidth(f);
            const move = (event: PointerEvent) => setWidths(old => ({...old, [f]: Math.max(48, Math.min(900, initial + event.clientX - x))}));
            const end = () => {el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', end);};
            el.addEventListener('pointermove', move); el.addEventListener('lostpointercapture', end, {once: true});
          }}/>
        </th>) : <th>Item</th>}</tr></thead><tbody>{rows.map((item, i) => <tr key={info.start+i}>{columns.length ? columns.map(f => <td key={f} >
          <DataValue value={readField(item, f)} query={query} onCopy={copy} mappingPath={mappingEnabled && Object.hasOwn(item.json, f) ? [f] : undefined}/><button type="button" className="dv-copy dv-cell-copy" title={`複製 ${f}`} aria-label={`複製 ${f}`} onClick={() => void copy(readField(item, f))}>⧉</button>
        </td>) : <td>{fields.length ? "目前沒有顯示欄位。" : "此 Item 為空物件。"}</td>}</tr>)}</tbody></table>
      </div>}
      {view === 'Table' && fields.length-hidden.filter(f=>fields.includes(f)).length > columns.length && <div className="dv-tools"><span>顯示 {columns.length} / {fields.length} 欄</span><button type="button" onClick={() => setColumnLimit(n => n + 40)}>顯示更多欄位</button></div>}
      {view === 'Schema' && <div className="ns-schema dv-schema">{schema.length ? schema.map(field => <SchemaRow
        key={field.name} field={field} query={query} onCopy={copy} parentPath={mappingEnabled ? [] : undefined}
      />) : <p className="ns-empty">此 Item 為空物件。</p>}</div>}
      {view === 'Schema' ? <small className="ns-limit">結構預覽：最多前 200 個符合的 Items、每個陣列前 25 個元素、12 層。Table／JSON 使用相同分頁，完整資料可用「複製 JSON」。</small> : <div className="ns-pagination">
        <button type="button" disabled={info.current === 0} onClick={() => setPage(info.current - 1)}>{t(language, 'previousDataPage')}</button>
        <span><input ref={pageInput} type="text" inputMode="numeric" aria-label={t(language, 'currentDataPage')} title={t(language, 'enterPageHint')}
          className="nce-field-control dv-page-input" defaultValue={info.current + 1}
          onBlur={event => { event.currentTarget.value = String(info.current + 1); }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            const value = event.currentTarget.value.trim();
            const next = /^\d+$/.test(value) ? Number(value) : 0;
            const valid = next >= 1 && next <= info.pages;
            if (valid) setPage(next - 1);
            event.currentTarget.value = String(valid ? next : info.current + 1);
          }}/>{' / '}{info.pages} · {info.start + 1}–{info.end} / {filtered.length}</span>
        <button type="button" disabled={info.current + 1 >= info.pages} onClick={() => setPage(info.current + 1)}>{t(language, 'nextDataPage')}</button>
        <select className="nce-field-control" aria-label={t(language, 'dataPageSize')} value={pageSize} onChange={e => {setPageSize(Number(e.target.value)); setPage(0);}}>{[10,25,50,100].map(n => <option key={n} value={n}>{t(language, 'dataPerPage', { count: n })}</option>)}</select>
      </div>}
    </>}
  </div>;
}
