const unavailableMessage =
  "無法連線到工作流程執行 API。請確認 npm run dev:execution 已啟動（預設 3001 埠）。";

function usesPublicExecution(base: string) {
  return base === "/api" && !["127.0.0.1", "localhost"].includes(window.location.hostname);
}

export async function fetchExecution(base: string, path: string, init: RequestInit) {
  const executionBase = usesPublicExecution(base) ? "/api/public" : base;

  let response: Response;
  try {
    response = await fetch(`${executionBase}${path}`, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error(unavailableMessage, { cause: error });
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
