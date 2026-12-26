// Metadata notifications contain no business data. Re-fetch through authenticated REST.
export const metadataRequestTimeoutMs=8000;
export const metadataChanged='overdrive:metadata-invalidated';
export const metadataNoPoll=import.meta.env?.VITE_METADATA_EVENTS_NO_POLL==='1';
export function metadataSocketUrl(origin:string){const url=new URL('/collab/metadata',origin);url.protocol=url.protocol==='https:'?'wss:':'ws:';return url.href;}
export function createMetadataSubscription({url,accountId,isCurrent,onInvalidation,onReady,makeSocket=(url:string)=>new WebSocket(url),retryMs=1000}:{
  url:string;accountId:string;isCurrent:()=>boolean;onInvalidation:()=>void;onReady:(ready:boolean)=>void;makeSocket?:(url:string)=>WebSocket;retryMs?:number;
}){
  let socket:WebSocket|null=null,disposed=false,ready=false,attempt=0,timer:ReturnType<typeof setTimeout>|undefined,watch:ReturnType<typeof setTimeout>|undefined;
  const seen=new Set<string>();
  const active=()=>!disposed&&isCurrent();
  const state=(value:boolean)=>{if(ready!==value){ready=value;onReady(value);}};
  function retry(){if(!active())return;clearTimeout(timer);timer=setTimeout(connect,Math.min(10000,retryMs*2**Math.min(attempt++,4))+Math.random()*Math.min(250,retryMs));}
  function connect(){if(!active())return;let ws:WebSocket;try{ws=makeSocket(url);}catch{retry();return;}socket=ws;
    const valid=()=>active()&&socket===ws;
    watch=setTimeout(()=>{if(valid()&&!ready)ws.close();},10000);
    ws.onmessage=event=>{
      if(!valid()||typeof event.data!=='string')return;
      let message;try{message=JSON.parse(event.data);}catch{ws.close();return;}
      if(message?.type==='metadata.ready'){
        if(message.accountId!==accountId){ws.close();return;}
        if(ready)return;
        clearTimeout(watch);attempt=0;seen.clear();state(true);onInvalidation();return;
      }
      if(message?.type==='metadata.invalidate'&&ready&&typeof message.id==='string'&&message.id.length<=64&&!seen.has(message.id)){
        seen.add(message.id);if(seen.size>512)seen.delete(seen.values().next().value!);onInvalidation();
      }
    };
    ws.onerror=()=>{if(valid())ws.close();};
    ws.onclose=()=>{if(socket!==ws)return;socket=null;clearTimeout(watch);state(false);retry();};
  }
  connect();
  return ()=>{disposed=true;clearTimeout(timer);clearTimeout(watch);state(false);const old=socket;socket=null;if(old){old.onmessage=null;old.onclose=null;old.onerror=null;old.close();}};
}
