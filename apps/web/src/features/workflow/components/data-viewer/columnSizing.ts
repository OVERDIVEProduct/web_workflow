import { readField, type ViewerItem } from './dataViewerUtils.ts';
export type ColumnSize = { key: string; min: number; preferred: number; flexible: boolean };
const textWidth = (text: string) => Array.from(text).reduce((n,c)=>n+(c.charCodeAt(0)>255?12:7),0);
export function measureColumns(fields: string[], items: ViewerItem[], mappingEnabled = false): ColumnSize[] {
  return fields.map(key => {
    const values = items.slice(0,100).map(item=>readField(item,key)).filter(v=>v!==null&&v!==undefined);
    const nested = values.some(v=>typeof v==='object');
    const strings = values.filter((v): v is string=>typeof v==='string');
    const content = Math.max(0,...values.map(v=>typeof v==='object'?220:textWidth(String(v).slice(0,100))));
    const gripWidth = mappingEnabled ? 13 : 0;
    const header = Math.min(260,textWidth(key)+24+gripWidth);
    const flexible = nested || strings.some(v=>v.length>15);
    const min = Math.max(header, nested?140:flexible?100:48);
    return {key,min,preferred:Math.max(min,Math.min(flexible?400:180,content+24+gripWidth)),flexible};
  });
}
export function fitColumns(columns: ColumnSize[], available: number, overrides: Record<string,number> = {}): number[] {
  const widths=columns.map(c=>Object.hasOwn(overrides,c.key)?Math.max(48,Math.min(900,overrides[c.key])):c.preferred);
  let excess=widths.reduce((a,b)=>a+b,0)-Math.max(0,available);
  const shrink=columns.map((c,i)=>Object.hasOwn(overrides,c.key)?0:Math.max(0,widths[i]-c.min));
  const capacity=shrink.reduce((a,b)=>a+b,0);
  if(excess>0&&capacity>0) widths.forEach((w,i)=>{widths[i]=w-shrink[i]*Math.min(1,excess/capacity);});
  excess=Math.max(0,available)-widths.reduce((a,b)=>a+b,0);
  const flexible=columns.map((c,i)=>c.flexible&&!Object.hasOwn(overrides,c.key)?i:-1).filter(i=>i>=0);
  if(excess>0&&flexible.length) flexible.forEach(i=>{widths[i]+=excess/flexible.length;});
  return widths.map(Math.floor);
}
