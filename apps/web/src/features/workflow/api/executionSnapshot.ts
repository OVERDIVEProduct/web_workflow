import type { DurabilityTracker } from "../../../../../../packages/shared/src/yjsDurability.js";

export type ExecutionVersion = { boardRevision: number; workflowRevision: number };

// Wait for the S4 durability barrier, never silently run a newer edit. The
// generation is captured synchronously after flushing the node configuration.
export async function awaitExecutionVersion({ tracker, requestConfirmation, isCurrent, signal, timeoutMs = 15_000, pollMs = 25 }: {
  tracker: DurabilityTracker;
  requestConfirmation: () => void;
  isCurrent: () => boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  pollMs?: number;
}): Promise<ExecutionVersion> {
  const generation = tracker.generation;
  const previousReceiptId = tracker.receipt?.id ?? 0;
  const deadline = Date.now() + timeoutMs;
  if (!signal?.aborted && isCurrent()) requestConfirmation(); // fresh barrier even if a previous receipt was saved
  for (;;) {
    if (signal?.aborted) throw Error("已取消等待執行。");
    if (!isCurrent() || tracker.generation !== generation) throw Error("等待儲存時白板內容已變更，請確認最新內容後再執行。");
    if (tracker.saved && tracker.receipt && tracker.receipt.id > previousReceiptId) return { boardRevision: tracker.receipt.boardRevision, workflowRevision: tracker.receipt.moduleRevisions.workflow };
    if (Date.now() >= deadline) throw Error("MySQL 尚未確認目前白板版本，未啟動執行。請確認連線與儲存狀態後再試。");
    requestConfirmation();
    await new Promise<void>(resolve => setTimeout(resolve, pollMs));
  }
}

// Capture a JSON-safe snapshot before asynchronous confirmation/network work.
export function captureExecutionPayload<T>(payload: T): T {
  return JSON.parse(JSON.stringify(payload)) as T;
}

export type BroadcastConsent = "everyone" | "here" | "both";

export async function submitConfirmedExecution<T extends { error?: string; code?: string; discord?: boolean; broadcast?: unknown }>(
  submit: (confirmWrites: boolean, confirmBroadcast?: BroadcastConsent) => Promise<{ response: { status: number; ok: boolean }; data: T }>,
  confirm: (message: string, discord: boolean, mention?: string) => boolean,
  signal?: AbortSignal,
) {
  if (signal?.aborted) throw Error("已取消等待執行。");
  let result = await submit(false);
  if (result.response.status === 409 && result.data.code === "CONFIRM_WRITES") {
    const { broadcast } = result.data;
    if (broadcast !== undefined && broadcast !== "everyone" && broadcast !== "here" && broadcast !== "both") return null;
    const mention = broadcast === "both" ? "@everyone / @here" : broadcast && "@" + broadcast;
    if (signal?.aborted || !confirm(result.data.error || "是否繼續發送 HTTP 寫入請求？", result.data.discord === true, mention)) return null;
    if (signal?.aborted) throw Error("已取消等待執行。");
    result = await submit(true, broadcast); // identical captured payload and expected Revision
  }
  return result;
}
