// Every running process reads its own cursor; a shared "sent" bit would lose
// notifications to the other process. A new process has no old live clients/runs.
// New connections reload authoritative data; historical events are retained for audit.
export function createMetadataFeed(pool,{onBatch=async()=>{},onState=()=>{},intervalMs=750,onError=()=>{}}={}){
  let cursor=null,ready=false,running=false,stopped=false,timer=null,inFlight=null;
  const state=value=>{if(ready!==value){ready=value;onState(value);}};
  async function read(){
    try{
      if(cursor===null){const [[row]]=await pool.query('SELECT CAST(COALESCE(MAX(audit_id),0) AS CHAR) AS event_cursor FROM event_outbox');if(stopped)return;cursor=BigInt(row.event_cursor);state(true);return;}
      const [rows]=await pool.execute(`SELECT CAST(o.audit_id AS CHAR) AS event_cursor,o.recipient_ids,a.request_id AS event_id
        FROM event_outbox o JOIN audit_logs a ON a.id=o.audit_id WHERE o.audit_id>CAST(? AS UNSIGNED) ORDER BY o.audit_id LIMIT 100`,[cursor.toString()]);
      if(stopped)return;
      const events=rows.map(row=>{
        const recipients=typeof row.recipient_ids==='string'?JSON.parse(row.recipient_ids):row.recipient_ids;
        if(!Array.isArray(recipients)||recipients.some(id=>typeof id!=='string')||typeof row.event_id!=='string')throw Error('Invalid metadata event');
        return {cursor:BigInt(row.event_cursor),id:row.event_id,recipients};
      });
      let last=cursor;for(const event of events){if(event.cursor<=last)throw Error('Invalid metadata event order');last=event.cursor;}
      if(events.length){await onBatch(events);if(stopped)return;cursor=last;}
      state(true);
    }catch(error){state(false);onError(error);}
  }
  function tick(){if(stopped)return Promise.resolve();if(inFlight)return inFlight;inFlight=read().finally(()=>{inFlight=null;});return inFlight;}
  async function loop(){if(stopped)return;await tick();if(!stopped){timer=setTimeout(loop,intervalMs);timer.unref?.();}}
  return {tick,start(){if(running||stopped)return;running=true;void loop();},async stop(){stopped=true;clearTimeout(timer);await inFlight;state(false);},isReady:()=>ready,cursor:()=>cursor?.toString()??null};
}
