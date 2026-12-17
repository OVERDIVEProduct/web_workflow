import WebSocket from 'ws';
import { getAccountSession } from './accountSessions.js';
export const METADATA_PATH='/collab/metadata';
export function attachMetadataGateway(server,{pool,allowedOrigins,getSession=getAccountSession,heartbeatMs=30_000}){
  const wss=new WebSocket.Server({noServer:true,maxPayload:1024});
  const clients=new Map();let ready=false,closed=false;
  const reject=(socket,code,reason)=>{if(!socket.destroyed){socket.write(`HTTP/1.1 ${code} ${reason}\r\nConnection: close\r\n\r\n`);socket.destroy();}};
  const send=(ws,message)=>{if(ws.readyState===WebSocket.OPEN){if(ws.bufferedAmount>64*1024){ws.close(1013,'Reload metadata');return;}ws.send(JSON.stringify(message));}};
  const current=async(ws,client)=>{
    try{const session=await getSession(pool,client.request);if(!session?.id||session.id!==client.id||session.anonymousDev||session.anonymousGuest){ws.close(4401,'Session expired');return false;}return clients.get(ws)===client&&ws.readyState===WebSocket.OPEN;}
    catch{ws.close(1011,'Session verification unavailable');return false;}
  };
  const upgrade=async(request,socket,head)=>{
    let url;try{url=new URL(request.url??'/','http://localhost');}catch{return;}
    if(url.pathname!==METADATA_PATH)return;
    if(closed||!ready)return reject(socket,503,'Service Unavailable');
    if(url.search||!request.headers.origin||!allowedOrigins.has(request.headers.origin))return reject(socket,403,'Forbidden');
    try{
      const session=await getSession(pool,request);
      if(!session?.id||session.anonymousDev||session.anonymousGuest)return reject(socket,401,'Unauthorized');
      if(socket.destroyed)return;if(!ready||closed)return reject(socket,503,'Service Unavailable');
      wss.handleUpgrade(request,socket,head,ws=>{
        const client={id:session.id,tokenHash:session.tokenHash,request,alive:true};clients.set(ws,client);
        ws.on('pong',()=>{client.alive=true;});ws.on('message',()=>ws.close(1008,'Read-only metadata channel'));
        ws.on('close',()=>clients.delete(ws));ws.on('error',()=>{clients.delete(ws);ws.terminate();});
        send(ws,{type:'metadata.ready',accountId:client.id});
      });
    }catch{reject(socket,503,'Service Unavailable');}
  };
  server.on('upgrade',upgrade);
  let checking=false;
  const heartbeat=setInterval(async()=>{if(checking||closed)return;checking=true;try{for(const [ws,client] of [...clients]){if(!client.alive){ws.terminate();continue;}if(await current(ws,client)){client.alive=false;ws.ping();}}}finally{checking=false;}},heartbeatMs);heartbeat.unref?.();
  return {
    setReady(value){ready=value;if(!value)for(const ws of clients.keys())ws.close(1012,'Metadata stream recovering');},
    async publish(events){
      // Coalesce each batch for each affected connected account. No resource IDs,
      // role, board names, global sequence, actor or recipient lists on the wire.
      const latest=new Map();for(const event of events)for(const id of event.recipients)latest.set(id,event.id);
      for(const [ws,client] of [...clients]){const id=latest.get(client.id);if(id&&await current(ws,client))send(ws,{type:'metadata.invalidate',id});}
    },
    closeAccountSession(tokenHash){if(!Buffer.isBuffer(tokenHash))return;for(const [ws,client] of clients)if(Buffer.isBuffer(client.tokenHash)&&client.tokenHash.equals(tokenHash))ws.close(4401,'Session expired');},
    close(){closed=true;ready=false;clearInterval(heartbeat);server.off('upgrade',upgrade);for(const ws of clients.keys())ws.terminate();clients.clear();wss.close();},
  };
}
