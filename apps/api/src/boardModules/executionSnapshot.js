import { BoardPersistenceError } from './errors.js';
import { isDiscordBroadcast } from '../../../../packages/shared/src/discordMessage.js';

export function snapshotVersion(snapshot) {
  return { boardRevision: snapshot.boardRevision, workflowRevision: snapshot.workflowRevision };
}

export function validateExpectedVersion(value) {
  if (!value || !['boardRevision', 'workflowRevision'].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0)) {
    throw new BoardPersistenceError('EXPECTED_REVISION_REQUIRED', '執行需要 MySQL 已確認的白板及 Workflow Revision，請重新同步後執行。', 400);
  }
  return { boardRevision: value.boardRevision, workflowRevision: value.workflowRevision };
}

export function assertExpectedVersion(snapshot, expected) {
  if (snapshot.boardRevision !== expected.boardRevision || snapshot.workflowRevision !== expected.workflowRevision) {
    throw new BoardPersistenceError('EXECUTION_REVISION_CONFLICT', '白板版本已變更，未啟動執行。請確認最新白板內容後再試。', 409);
  }
}

export function requiresWriteConfirmation(nodes) {
  return nodes.some(node => node?.type === 'discord' ||
    (node?.type === 'httpRequest' && ['POST','PUT','PATCH','DELETE'].includes(String(node.data?.config?.method).toUpperCase())));
}

export function discordBroadcast(nodes) {
  let broadcast;
  for (const node of nodes) {
    const mode = node?.type === 'discord' && node.data?.config?.mentionMode;
    if (!isDiscordBroadcast(mode)) continue;
    if (broadcast && broadcast !== mode) return 'both';
    broadcast = mode;
  }
  return broadcast;
}

// A generic "send" consent from an older tab is insufficient for a broadcast.
export function pendingConfirmation(nodes, input, test = false) {
  if (!requiresWriteConfirmation(nodes)) return;
  const prompt = writeConfirmation(nodes, test);
  if (input.confirmWrites !== true || (prompt.broadcast && input.confirmBroadcast !== prompt.broadcast))
    return prompt;
}

export function writeConfirmation(nodes, test = false) {
  if (nodes.some(node => node?.type === 'discord')) {
    const broadcast = discordBroadcast(nodes);
    if (broadcast) {
      const mention = broadcast === 'both' ? '@everyone / @here' : '@' + broadcast;
      return { code: 'CONFIRM_WRITES', discord: true, broadcast, error: '此操作可能傳送 Discord 全體通知（' + mention + '），是否繼續？' };
    }
    return { code: 'CONFIRM_WRITES', discord: true, error: '這次操作可能會傳送 Discord 訊息或修改外部資料，是否繼續？' };
  }
  return { code: 'CONFIRM_WRITES', error: '這次' + (test ? '測試' : '執行') + '可能會發送修改外部資料的 HTTP 請求，是否繼續？' };
}
