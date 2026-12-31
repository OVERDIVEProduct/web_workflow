import type {Graph} from '../collaboration/useCollaborativeWorkflow';
import { csrfAwareFetch as fetch } from '../../security/csrf';

const base=(import.meta.env.VITE_API_BASE_URL || '/backend').replace(/\/$/,'');
export type DemoRole = 'owner' | 'editor' | 'viewer';
export type DemoPermissions = {
  allowEditorRun: boolean;
  allowEditorCopy: boolean;
  allowEditorShare: boolean;
  allowViewerResults: boolean;
  allowViewerComments: boolean;
  sharingEnabled: boolean;
};
export type DemoRoom = {
  id: string;
  name: string;
  token: string;
  participantId: string;
  nickname: string;
  role: DemoRole;
  expiresAt: number;
  viewerToken?: string;
  editorToken?: string;
  permissions: DemoPermissions;
  participants: {id: string; nickname: string; role: DemoRole; online: boolean}[];
};
export type DemoRoomAction =
  | {action: 'state' | 'close'}
  | {action: 'rename'; name: string}
  | {action: 'nickname'; nickname: string}
  | {action: 'permissions'; permissions: Partial<DemoPermissions>}
  | {action: 'remove'; participantId: string}
  | {action: 'rotate'; role?: 'editor' | 'viewer'};

export function canSaveDemo(room?: DemoRoom): boolean {
  return !room || room.role === 'owner' || (room.role === 'editor' && room.permissions.allowEditorCopy);
}

export class DemoRoomError extends Error {
  readonly status: number;
  constructor(status: number) {
    super('DemoRoomError');
    this.status = status;
  }
}
async function roomRequest<T>(path: string, body: object): Promise<T> {
  const response = await fetch(`${base}/api/demo/rooms${path}`, {
    method: 'POST', headers: {'content-type':'application/json'}, cache: 'no-store',
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new DemoRoomError(response.status);
  return await response.json() as T;
}
export function createDemoRoom(graph: Graph, name?: string, nickname?: string) {
  return roomRequest<{id:string;name:string;ownerToken:string;editorToken:string;viewerToken:string;expiresAt:number}>(
    '', {graph: {nodes: graph.nodes, edges: graph.edges, groups: graph.groups ?? []}, name, nickname},
  );
}
export function joinDemoRoom(id: string, credentials: {
  token?: string; participantToken?: string; nickname?: string;
  previousByRole?: {editor?: string; viewer?: string};
}) {
  return roomRequest<DemoRoom>(`/${encodeURIComponent(id)}/join`, credentials);
}
export function manageDemoRoom(id: string, token: string, action: DemoRoomAction) {
  return roomRequest<DemoRoom | {closed:true}>(`/${encodeURIComponent(id)}/manage`, {token, ...action});
}
export async function getDemoRoom(id: string, token: string): Promise<DemoRoom> {
  const result = await manageDemoRoom(id, token, {action:'state'});
  if ('closed' in result) throw new DemoRoomError(404);
  return result;
}
export const demoRoomUrl=(id:string,token:string)=>`${location.origin}/demo/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
