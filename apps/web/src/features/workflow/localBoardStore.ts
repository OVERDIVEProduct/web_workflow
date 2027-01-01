import type { WorkflowDocument } from './types/workflow';

const databaseName = 'overdrive-local-boards';
const storeName = 'documents';
let opening: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  if (!opening) opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
    request.onerror = () => reject(request.error ?? Error('無法開啟本機白板資料庫。'));
    request.onblocked = () => reject(Error('本機白板資料庫被其他分頁占用，請關閉舊分頁。'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}
function assertLocalId(id: string) {
  if (!id || id.startsWith('board-')) throw Error('正式白板不可寫入本機草稿資料庫。');
}
export function cleanLocalDocument(document: WorkflowDocument): WorkflowDocument {
  assertLocalId(document.id);
  return JSON.parse(JSON.stringify({ id: document.id, nodes: document.nodes.map(({selected, dragging, resizing, ...node}) => node),
    edges: document.edges.map(({selected, ...edge}) => edge), groups: document.groups ?? [] }));
}
function validateDocument(id: string, value: unknown): WorkflowDocument {
  if (!value || typeof value !== 'object') throw Error('本機白板資料格式無效。');
  const doc = value as WorkflowDocument;
  if (doc.id !== id || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges) || (doc.groups !== undefined && !Array.isArray(doc.groups))) throw Error('本機白板資料格式無效；未覆蓋原始資料。');
  return cleanLocalDocument(doc);
}
async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = operation(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error ?? request.error ?? Error('本機白板儲存失敗。'));
  });
}
export async function readLocalDocument(id: string, recoverLegacy?: () => WorkflowDocument | undefined): Promise<WorkflowDocument | undefined> {
  assertLocalId(id);
  // Reopening within this tab must wait for a queued save/delete to finish.
  await writes.get(id);
  const existing = await transaction('readonly', store => store.get(id));
  if (existing !== undefined) return validateDocument(id, existing);
  // Copy once; never delete the legacy backup or replace an existing IndexedDB record.
  const legacy = localStorage.getItem(`overdrive:workflow:${id}`);
  const recovered = legacy === null ? recoverLegacy?.() : JSON.parse(legacy);
  if (recovered === undefined) return undefined;
  const document = validateDocument(id, recovered);
  try { await transaction('readwrite', store => store.add(document)); }
  catch (error) {
    const concurrent = await transaction('readonly', store => store.get(id));
    if (concurrent === undefined) throw error;
    return validateDocument(id, concurrent);
  }
  return document;
}
const writes = new Map<string, Promise<unknown>>();
function enqueueLocalWrite(id: string, operation: () => Promise<void>): Promise<void> {
  const write = (writes.get(id) ?? Promise.resolve()).catch(() => {}).then(operation);
  writes.set(id, write);
  return write.finally(() => { if (writes.get(id) === write) writes.delete(id); });
}
export function writeLocalDocument(document: WorkflowDocument): Promise<void> {
  const clean = cleanLocalDocument(document);
  return enqueueLocalWrite(clean.id, async () => { await transaction('readwrite', store => store.put(clean)); });
}
export function addLocalDocument(document: WorkflowDocument): Promise<void> {
  const clean = cleanLocalDocument(document);
  return enqueueLocalWrite(clean.id, async () => { await transaction('readwrite', store => store.add(clean)); });
}
export function removeLocalDocument(id: string): Promise<void> {
  assertLocalId(id);
  return enqueueLocalWrite(id, async () => { await transaction('readwrite', store => store.delete(id)); });
}

/** Include older copies that predate the demo library, without reading their graphs. */
export async function listDemoDraftIds(): Promise<string[]> {
  const keys = await transaction('readonly', store => store.getAllKeys());
  return keys.filter((key): key is string => typeof key === 'string' && /^demo-draft-[0-9a-f-]{36}$/.test(key));
}
