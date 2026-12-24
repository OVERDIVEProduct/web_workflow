import type {Graph} from '../collaboration/useCollaborativeWorkflow';
import { csrfAwareFetch as fetch } from '../../security/csrf';

const base=(import.meta.env.VITE_API_BASE_URL || '/backend').replace(/\/$/,'');
export type DemoRoom={id:string;token:string;role:'editor'|'viewer';expiresAt:number;viewerToken?:string};
export async function createDemoRoom(graph:Graph){
  const response=await fetch(`${base}/api/demo/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({graph:{nodes:graph.nodes,edges:graph.edges,groups:graph.groups??[]}})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'無法建立範例協作房間。');
  return data as {id:string;editorToken:string;viewerToken:string;expiresAt:number};
}
export async function getDemoRoom(id:string,token:string):Promise<DemoRoom>{
  const response=await fetch(`${base}/api/demo/rooms/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`,{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Object.assign(Error(data.error??'範例協作房間不存在或已過期。'),{status:response.status});
  return {...data,token} as DemoRoom;
}
export const demoRoomUrl=(id:string,token:string)=>`${location.origin}/demo/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
export async function runDemoWorkflow(graph:Graph,triggerId:string,room?:Pick<DemoRoom,'id'|'token'>,targetNodeId?:string,signal?:AbortSignal){
  const response=await fetch(`${base}/api/demo/runs`,{method:'POST',signal,headers:{'content-type':'application/json'},
    body:JSON.stringify({graph:{nodes:graph.nodes,edges:graph.edges,groups:graph.groups??[]},triggerId,targetNodeId,
      ...(room?{roomId:room.id,token:room.token}:{})})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'範例執行失敗。');
  return data;
}
export async function runDemoStep(node:unknown,inputItems:unknown[],room?:Pick<DemoRoom,'id'|'token'>,signal?:AbortSignal){
  const response=await fetch(`${base}/api/demo/steps`,{method:'POST',signal,headers:{'content-type':'application/json'},
    body:JSON.stringify({node,inputItems,...(room?{roomId:room.id,token:room.token}:{})})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'範例單節點執行失敗。');
  return data;
}
