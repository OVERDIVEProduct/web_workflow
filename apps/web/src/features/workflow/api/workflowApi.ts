import { checkNameResponse } from '../../resourceNames.ts';
import { fetchBoard, BoardRequestError } from "./anonymousSession.ts";
import { csrfAwareFetch } from "../../security/csrf.ts";
import type { WorkflowDocument } from "../types/workflow";
import type { BoardExportDocument } from "./boardTransfer";
import { BoardTransferError, transferResponseError } from "./boardTransferFeedback.ts";
import { normalizeServerBoard, type Board } from "../boardState.ts";

const apiBaseUrl = (import.meta.env?.VITE_API_BASE_URL || "/backend").replace(/\/$/, "");

export function boardAvatarSource(boardId: string, accountId: unknown, version?: unknown): string | undefined {
  if (typeof accountId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(accountId)) return;
  const query = typeof version === "number" && Number.isSafeInteger(version) && version > 0 ? `?v=${version}` : "";
  return `${apiBaseUrl}/api/boards/${encodeURIComponent(boardId)}/avatars/${accountId}${query}`;
}

export async function createBoardOnServer(input: {
  projectId?: string;
  name: string;
  metadata?: Record<string, unknown>;
  graph?: Omit<WorkflowDocument, "id">;
}): Promise<{ boardId: string; moduleRevisions: Record<string, number>; board?: { project_id?: string | null } }> {
  const response = await fetchBoard(`${apiBaseUrl}/api/boards`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown; code?: string } | null;
    checkNameResponse(body);
    const reason = body?.error;
    const message = response.status === 401 ? "登入已失效，請重新登入後再建立白板。"
      : response.status === 403 && reason === "來源未授權。" ? "目前網站網址未獲伺服器授權，請從正式網站入口開啟後重試。"
      : response.status === 403 && reason === "沒有白板存取權限。" ? "你沒有在此位置建立白板的權限。"
      : `伺服器建立白板失敗（HTTP ${response.status}）。`;
    throw new Error(message);
  }
  const result = await response.json();
  if (typeof result?.boardId !== "string" || !result.boardId.startsWith("board-")) throw new Error("伺服器建立回應缺少有效 Board ID；請重新整理清單確認結果，不要直接重試。");
  return result;
}

export async function fetchWorkflowDocument(id: string, signal?: AbortSignal): Promise<{ document: WorkflowDocument; moduleRevisions: Record<string, number>; projectId: string | null; board: Board } | null> {
  const response = await fetchBoard(`${apiBaseUrl}/api/boards/${encodeURIComponent(id)}`, { credentials: "include", cache: 'no-store', signal });
  if (response.status === 404) return null;
  if (!response.ok) throw Object.assign(new Error(`Workflow API GET failed: ${response.status}`), {status:response.status});
  const payload = (await response.json()) as {
    graph: WorkflowDocument;
    moduleRevisions: Record<string, number>;
    board: Record<string, unknown>;
  };
  if (!payload.graph || !Array.isArray(payload.graph.nodes) || !Array.isArray(payload.graph.edges)) {
    throw new Error("Workflow API returned an invalid graph");
  }
  if (!payload.moduleRevisions || typeof payload.moduleRevisions !== "object" || ["canvas", "workflow"].some(key => !Number.isInteger(payload.moduleRevisions[key]) || payload.moduleRevisions[key] < 0)) throw new Error("Workflow API returned invalid module revisions");
  if (payload.board?.id !== id) throw new Error("Workflow API returned a mismatched board");
  return {
    document: { id, nodes: payload.graph.nodes, edges: payload.graph.edges, groups: payload.graph.groups ?? [] },
    moduleRevisions: payload.moduleRevisions,
    board: normalizeServerBoard(payload.board),
    projectId: typeof payload.board?.projectId === "string" ? payload.board.projectId
      : typeof payload.board?.project_id === "string" ? payload.board.project_id : null,
  };
}

export async function saveWorkflowDocument(document: WorkflowDocument, moduleRevisions: Record<string, number>): Promise<Record<string, number>> {
  const response = await fetchBoard(`${apiBaseUrl}/api/boards/${encodeURIComponent(document.id)}`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      graph: { nodes: document.nodes, edges: document.edges, groups: document.groups ?? [] },
      moduleRevisions,
    }),
  });
  if (!response.ok) {
    const error = new Error(`Workflow API PUT failed: ${response.status}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const result = await response.json() as { moduleRevisions: Record<string, number> };
  return result.moduleRevisions;
}

export async function exportBoardJsonFromServer(id: string, includePinnedData: boolean): Promise<BoardExportDocument> {
  const query = includePinnedData ? "?includePinnedData=true" : "";
  let response: Response;
  try {
    response = await fetchBoard(apiBaseUrl + "/api/boards/" + encodeURIComponent(id) + "/export" + query, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(30000) });
  } catch (cause) {
    if ((cause as { status?: number })?.status === 401) throw new BoardTransferError('transferSessionExpired');
    throw new BoardTransferError('transferExportFailed');
  }
  if (!response.ok) throw transferResponseError(response.status, 'export');
  try { return await response.json() as BoardExportDocument; }
  catch { throw new BoardTransferError('transferInvalidExport'); }
}
export async function importBoardJsonToServer(targetProjectId: string | undefined, document: BoardExportDocument): Promise<{ boardId: string; board?: { project_id?: string | null } }> {
  let response: Response;
  try {
    response = await fetchBoard(apiBaseUrl + "/api/boards/import", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetProjectId: targetProjectId ?? null, document }), signal: AbortSignal.timeout(30000),
    });
  } catch (cause) {
    if ((cause as { status?: number })?.status === 401) throw new BoardTransferError('transferSessionExpired');
    throw new BoardTransferError('transferImportUnconfirmed');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (body?.code === 'DUPLICATE_RESOURCE_NAME') {
      throw new BoardTransferError('duplicateResourceName');
    }
    throw transferResponseError(response.status, 'import');
  }
  const result = await response.json().catch(() => null);
  if (typeof result?.boardId !== "string" || !result.boardId.startsWith("board-")) throw new BoardTransferError('transferImportUnconfirmed');
  return result;
}

export type BoardAccess = {
  accessRole: NonNullable<Board['accessRole']>;
  projectId: string | null;
  directTeamId: string | null;
};

// Read-only probes must not invalidate the whole app on a single failed request.
// The access endpoint verifies the current member and ACL in the same transaction.
export async function fetchBoardAccess(id: string, accountId: string, signal: AbortSignal): Promise<BoardAccess> {
  const response = await csrfAwareFetch(`${apiBaseUrl}/api/boards/${encodeURIComponent(id)}/access`, {
    credentials: 'include', referrerPolicy: 'same-origin', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new BoardRequestError('白板權限重查失敗', response.status);
  const value = await response.json();
  if (value?.accountId && value.accountId !== accountId) throw new BoardRequestError('登入身分已變更。', 401);
  if (value?.boardId !== id || value.accountId !== accountId ||
      !['owner','editor','viewer','guest-editor','guest-viewer'].includes(value.accessRole) ||
      ![value.projectId, value.directTeamId].every(v => v === null || typeof v === 'string')) {
    throw Error('白板權限回應不一致。');
  }
  return value;
}
