import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMetadataSubscription,metadataSocketUrl,metadataNoPoll } from '../src/features/workflow/api/metadataEvents.ts';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('S09 subscription ignores duplicate and stale account events; reconnect re-fetches',async()=>{
 let current=true,invalidations=0;const sockets=[],states=[];
 const dispose=createMetadataSubscription({url:'ws://local/collab/metadata',accountId:'a',isCurrent:()=>current,onInvalidation:()=>invalidations++,onReady:v=>states.push(v),retryMs:5,makeSocket:()=>{const ws={close(){this.onclose?.();},emit(v){this.onmessage?.({data:JSON.stringify(v)});}};sockets.push(ws);return ws;}});
 try{await pause(5);const a=sockets[0];a.emit({type:'metadata.invalidate',id:'early'});assert.equal(invalidations,0);a.emit({type:'metadata.ready',accountId:'a'});a.emit({type:'metadata.invalidate',id:'e'});a.emit({type:'metadata.ready',accountId:'a'});a.emit({type:'metadata.invalidate',id:'e'});assert.equal(invalidations,2);a.close();await pause(20);const b=sockets.at(-1);assert.notEqual(a,b);a.emit({type:'metadata.invalidate',id:'stale'});b.emit({type:'metadata.ready',accountId:'a'});assert.equal(invalidations,3);current=false;b.emit({type:'metadata.invalidate',id:'late'});assert.equal(invalidations,3);assert.deepEqual(states,[true,false,true]);}finally{dispose();}
});
test('S09 wrong ready account never authorizes invalidation; dispose cancels reconnect',async()=>{let ws,n=0;const stop=createMetadataSubscription({url:'ws://local',accountId:'a',isCurrent:()=>true,onInvalidation:()=>n++,onReady:()=>{},retryMs:5,makeSocket:()=>ws={close(){this.onclose?.();}}});await pause(5);ws.onmessage({data:'{"type":"metadata.ready","accountId":"b"}'});assert.equal(n,0);stop();await pause(20);assert.equal(n,0);});
test('S09 WS uses same origin and polling remains default pending real environment acceptance',()=>{assert.equal(metadataSocketUrl('https://example.invalid/foo'),'wss://example.invalid/collab/metadata');assert.equal(metadataNoPoll,false);const layout=readFileSync(new URL('../src/components/layout/AppLayout.tsx',import.meta.url),'utf8');assert.match(layout,/metadataNoPoll\s*&&\s*metadataReady/);assert.match(layout,/15_000|15000/);});
