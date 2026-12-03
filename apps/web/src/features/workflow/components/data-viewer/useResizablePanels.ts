import { useEffect, useRef, useState, type PointerEvent } from 'react';
const defaults = [33,33];
export function useResizablePanels() {
  const ref=useRef<HTMLDivElement>(null);
  const [sizes,setSizes]=useState<number[]>(()=>{try{const a=JSON.parse(localStorage.getItem('overdrive.dv31.panels')||'null');if(Array.isArray(a)&&a.length===2&&a.every(v=>typeof v==='number'&&v>=20&&v<=60)&&a[0]+a[1]<=80)return a;}catch{/* optional */}return defaults;});
  const [focus,setFocus]=useState<'input'|'output'|null>(null);
  useEffect(()=>{try{localStorage.setItem('overdrive.dv31.panels',JSON.stringify(sizes));}catch{/* optional */}},[sizes]);
  function adjust(index:number,delta:number,initial=sizes) {setSizes(initial.map((v,i)=>i===index?Math.max(20,Math.min(80-initial[1-index],v+delta)):v));}
  function drag(index:number,e:PointerEvent<HTMLDivElement>){const el=e.currentTarget;const width=ref.current?.clientWidth||1;const start=e.clientX;const initial=[...sizes];el.setPointerCapture(e.pointerId);const move=(ev:globalThis.PointerEvent)=>adjust(index,(ev.clientX-start)/width*100*(index===0?1:-1),initial);const end=()=>{el.removeEventListener('pointermove',move);el.removeEventListener('lostpointercapture',end);};el.addEventListener('pointermove',move);el.addEventListener('lostpointercapture',end,{once:true});}
  return {ref,sizes,focus,setFocus,adjust,drag,reset:()=>{setSizes(defaults);setFocus(null);}};
}
