// Metadata notifications contain no business data. Re-fetch through authenticated REST.
export const metadataRequestTimeoutMs=8000;
export const metadataChanged='overdrive:metadata-invalidated';
export const metadataNoPoll=import.meta.env?.VITE_METADATA_EVENTS_NO_POLL==='1';
export function metadataSocketUrl(origin:string){const url=new URL('/collab/metadata',origin);url.protocol=url.protocol==='https:'?'wss:':'ws:';return url.href;}
export type MetadataDiagnostic = { event: 'connecting'|'open'|'ready'|'error'|'closed'|'disposed'|'timeout'|'denied'|'retry'; code?:number; state?:number; delayMs?:number };
export function createMetadataSubscription({url,accountId,isCurrent,onInvalidation,onReady,onDenied,onDiagnostic,makeSocket=(url:string)=>new WebSocket(url),retryMs=1000}:{
  url:string;accountId:string;isCurrent:()=>boolean;onInvalidation:()=>void;onReady:(ready:boolean)=>void;onDenied?:()=>void;
  onDiagnostic?:(event:MetadataDiagnostic)=>void;makeSocket?:(url:string)=>WebSocket;retryMs?:number;
}){
  let socket:WebSocket|null=null,disposed=false,denied=false,ready=false,attempt=0;
  let timer:ReturnType<typeof setTimeout>|undefined,watch:ReturnType<typeof setTimeout>|undefined;
  const seen=new Set<string>();
  const active=()=>!disposed&&!denied&&isCurrent();
  const diagnostic=(event:MetadataDiagnostic)=>{
    onDiagnostic?.(event);
    if(import.meta.env?.VITE_CONNECTION_DIAGNOSTICS==='1')console.debug('[metadata]',event);
  };
  const state=(value:boolean)=>{if(ready!==value){ready=value;onReady(value);}};
  function retire(ws:WebSocket){
    ws.onmessage=null;ws.onerror=null;ws.onclose=null;ws.onopen=null;
    if(ws.readyState===0){
      // Native close() during CONNECTING emits a browser warning. Let a cancelled
      // handshake finish, ignore all data, then close; never retain it indefinitely.
      const deadline=setTimeout(()=>{ws.onopen=null;ws.onclose=null;ws.onerror=null;if(ws.readyState===0||ws.readyState===1)ws.close();},10000);
      ws.onopen=()=>{clearTimeout(deadline);ws.onopen=null;ws.onclose=null;ws.onerror=null;ws.close(1000);};
      ws.onclose=()=>{clearTimeout(deadline);ws.onopen=null;ws.onclose=null;ws.onerror=null;};
    }else if(ws.readyState===1||ws.readyState===undefined){ws.close(1000);}
  }
  function deny(code?:number){
    denied=true;clearTimeout(timer);clearTimeout(watch);state(false);diagnostic({event:'denied',code});
    const old=socket;socket=null;if(old)retire(old);onDenied?.();
  }
  function retry(){
    if(!active())return;clearTimeout(timer);
    const delayMs=Math.min(10000,retryMs*2**Math.min(attempt++,4))+Math.random()*Math.min(250,retryMs);
    diagnostic({event:'retry',delayMs});timer=setTimeout(connect,delayMs);
  }
  function connect(){
    if(!active())return;
    let ws:WebSocket;try{ws=makeSocket(url);}catch{diagnostic({event:'error'});retry();return;}socket=ws;
    diagnostic({event:'connecting'});
    const valid=()=>active()&&socket===ws;
    watch=setTimeout(()=>{if(valid()&&!ready){diagnostic({event:'timeout',state:ws.readyState});ws.close();}},10000);
    ws.onopen=()=>{if(valid())diagnostic({event:'open'});};
    ws.onmessage=event=>{
      if(!valid()||typeof event.data!=='string')return;
      let message;try{message=JSON.parse(event.data);}catch{ws.close();return;}
      if(message?.type==='metadata.ready'){
        if(message.accountId!==accountId){deny();return;}
        if(ready)return;
        clearTimeout(watch);attempt=0;seen.clear();state(true);diagnostic({event:'ready'});onInvalidation();return;
      }
      if(message?.type==='metadata.invalidate'&&ready&&typeof message.id==='string'&&message.id.length<=64&&!seen.has(message.id)){
        seen.add(message.id);if(seen.size>512)seen.delete(seen.values().next().value!);onInvalidation();
      }
    };
    ws.onerror=()=>{if(valid())diagnostic({event:'error',state:ws.readyState});};
    ws.onclose=event=>{
      if(socket!==ws)return;diagnostic({event:'closed',code:event?.code});
      if(event?.code===4401||event?.code===4403){deny(event.code);return;}
      socket=null;clearTimeout(watch);state(false);retry();
    };
  }
  // Defer the initial connection so a dev remount can cancel before creating a socket.
  timer=setTimeout(connect,0);
  return ()=>{
    disposed=true;clearTimeout(timer);clearTimeout(watch);state(false);
    const old=socket;socket=null;diagnostic({event:'disposed',state:old?.readyState});if(old)retire(old);
  };
}
