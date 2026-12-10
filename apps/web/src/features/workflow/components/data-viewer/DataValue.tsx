import { useState, type ReactNode } from 'react';
import { displayValue, isContainer, typeName } from './dataViewerUtils';
import MappableField from './MappableField';
import type { InputFieldReference } from '../../nodes/shared/inputFieldDrag';

export function Highlight({ value, query }: { value: string; query: string }) {
  const term = query.trim();
  if (!term) return <>{value}</>;
  const parts: ReactNode[] = [];
  const lower = value.toLowerCase();
  let start = 0;
  let index = lower.indexOf(term.toLowerCase());
  while (index >= 0) {
    parts.push(value.slice(start, index), <mark key={index}>{value.slice(index, index + term.length)}</mark>);
    start = index + term.length;
    index = lower.indexOf(term.toLowerCase(), start);
  }
  parts.push(value.slice(start));
  return <>{parts}</>;
}

export default function DataValue({ value, query, depth = 0, onCopy, mappingPath }: { value: unknown; query: string; depth?: number; onCopy: (value: unknown) => void; mappingPath?: InputFieldReference["segments"] }) {
  const [open, setOpen] = useState(depth < 2);
  const [limit, setLimit] = useState(20);
  const entries = isContainer(value) ? Object.entries(value) : [];
  if (!entries.length) return <span className={`dv-value dv-${typeName(value)}`}><MappableField name={displayValue(value)} reference={mappingPath ? () => ({ segments: mappingPath, types: [typeName(value)], valueSource: { value } }) : undefined}><Highlight value={displayValue(value)} query={query}/></MappableField></span>;
  return <div className="dv-tree">
    <button type="button" className="dv-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} {Array.isArray(value) ? `Array (${entries.length})` : `Object (${entries.length})`}</button>
    {mappingPath && <MappableField name={Array.isArray(value) ? "陣列值" : "物件值"} reference={() => ({ segments: mappingPath, types: [typeName(value)], valueSource: { value } })}>拖曳{Array.isArray(value) ? "陣列" : "物件"}值</MappableField>}
    {open && <div className="dv-children">
      {entries.slice(0, limit).map(([key, child]) => {
        const childPath = mappingPath && [...mappingPath, Array.isArray(value) ? Number(key) : key];
        const label = Array.isArray(value) ? `[${key}]` : key;
        return <div className="dv-child" key={key}>
        <div className="dv-child-label"><strong><MappableField name={label} reference={childPath ? () => ({ segments: childPath, types: [typeName(child)] }) : undefined}><Highlight value={label} query={query}/></MappableField></strong><button type="button" className="dv-copy" title={`複製 ${key}`} aria-label={`複製 ${key}`} onClick={() => onCopy(child)}>⧉</button></div>
        <DataValue value={child} query={query} depth={depth + 1} onCopy={onCopy} mappingPath={childPath}/>
      </div>; })}
      {limit < entries.length && <button type="button" className="dv-toggle" onClick={() => setLimit(n => n + 20)}>顯示更多（剩餘 {entries.length - limit}）</button>}
    </div>}
  </div>;
}
