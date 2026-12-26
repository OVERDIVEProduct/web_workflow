import { BoardPersistenceError } from './errors.js';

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

export function writeConfirmation(nodes, test = false) {
  if (nodes.some(node => node?.type === 'discord')) {
    return { code: 'CONFIRM_WRITES', discord: true, error: '這次操作可能會傳送 Discord 訊息或修改外部資料，是否繼續？' };
  }
  return { code: 'CONFIRM_WRITES', error: '這次' + (test ? '測試' : '執行') + '可能會發送修改外部資料的 HTTP 請求，是否繼續？' };
}
