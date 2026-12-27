import { ensureAnonymousSession, captureBoardSessionGeneration, assertBoardSessionGeneration, invalidateBoardSession } from "./anonymousSession.ts";
import { csrfAwareFetch as fetch, CsrfOriginError } from '../../security/csrf.ts';
const unavailableMessage =
  "無法連線到工作流程執行 API。請確認 npm run dev:execution 已啟動（預設 3001 埠）。";

export async function fetchExecution(base: string, path: string, init: RequestInit, onReadDenied?: () => void) {
  const executionBase = base;
  const boardRequest = path.startsWith("/boards/");
  const epoch = captureBoardSessionGeneration();

  if (path.startsWith("/boards/") && (path.endsWith("/runs") || path.endsWith("/steps")) && init.method === "POST") await ensureAnonymousSession();
  if (boardRequest) assertBoardSessionGeneration(epoch);
  let response: Response;
  try {
    response = await fetch(`${executionBase}${path}`, { ...init, ...(path.startsWith("/boards/") ? { credentials: "include", referrerPolicy: "same-origin" } : {}) });
  } catch (error) {
    if (error instanceof CsrfOriginError) throw error;
    if (init.signal?.aborted) throw error;
    throw new Error(unavailableMessage, { cause: error });
  }

  if (boardRequest) {
    assertBoardSessionGeneration(epoch);
    if (init.signal?.aborted) throw init.signal.reason;
    if (onReadDenied && (init.method ?? 'GET') === 'GET' && [401, 403].includes(response.status)) {
      onReadDenied();
    } else if (response.status === 401) invalidateBoardSession();
  }
  if (response.status >= 500 && !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(unavailableMessage);
  }

  return response;
}

export async function readExecutionJson(response: Response) {
  try {
    return await response.json();
  } catch (error) {
    throw new Error(`執行 API 回傳無法讀取的資料（HTTP ${response.status}）。請確認已啟動 npm run dev:execution。`, { cause: error });
  }
}
