import test from 'node:test';
import { readLocalDocument } from '../src/features/workflow/localBoardStore.ts';
import { installMemoryIndexedDB } from './support/memory-indexeddb.mjs';
installMemoryIndexedDB();
import assert from 'node:assert/strict';
import { boardMode, mayExecute, mayUseComments, normalizeServerBoard, visibleLocalBoards, ServerBoardCatalogue } from '../src/features/workflow/boardState.ts';
import { getBoards, refreshBoardsFromServer, saveBoard, createLocalBoard, deleteBoard, renameBoard } from '../src/features/workflow/boards.ts';
import { fetchWorkflowDocument, createBoardOnServer, importBoardJsonToServer, exportBoardJsonFromServer } from '../src/features/workflow/api/workflowApi.ts';

const storage = new Map();
let failKey;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => { if (key === failKey) throw Error('quota'); storage.set(key, String(value)); },
  removeItem: key => storage.delete(key),
} });
Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: {'content-type':'application/json'} });
let respond = () => json({ boards: [] });
let sessionResponse = () => json({kind:'member',canCreateServer:true,devAvailable:false,personal:true});
const calls = [];
globalThis.fetch = async (url, options) => {
  calls.push({ url, options });
  if (url.endsWith('/api/auth/board-session')) return sessionResponse();
  if (url.endsWith('/api/auth/anonymous-session')) throw Error('normal session must not bootstrap dev'); // normal non-anonymous mode
  return respond(url, options);
};
const row = (id, name = 'server') => ({ id, name, projectId: null, metadata: { settings: { width: 200 } }, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-08T00:00:00Z' });
const local = (id, name = 'local') => ({ id, name, storage: 'local', owner: 'self', createdAt: 1 });
const remote = (id, name) => ({ ...local(id, name), storage: 'server' });
const ids = () => getBoards().map(b => b.id);

test('S3 mode: imported server board, notice and unknown/deleted links never become local drafts', () => {
  assert.equal(boardMode('demo'), 'demo');
  assert.equal(boardMode('local-draft', local('local-draft')), 'local');
  assert.equal(boardMode('old-uuid', local('old-uuid')), 'local');
  assert.equal(boardMode('board-imported', local('board-imported')), 'server');
  assert.equal(boardMode('board-imported', remote('board-imported')), 'server');
  assert.equal(boardMode('unknown-uuid'), 'server');
  assert.equal(boardMode('local-missing'), 'server');
  assert.equal(boardMode('unknown-uuid', local('other')), 'server');
  localStorage.setItem('overdrive:board-import-notice:board-imported', 'success');
  assert.equal(boardMode('board-imported', remote('board-imported')), 'server');
});

test('S3 access: local/demo execute and authorized server execute, never denied/loading/template test', () => {
  for (const access of ['local', 'authorized']) assert.equal(mayExecute(access, true, false), true);
  for (const access of ['denied', 'loading']) assert.equal(mayExecute(access, true, false), false);
  assert.equal(mayExecute('authorized', false, false), false);
  assert.equal(mayExecute('local', true, true), false);
});

test('local comment access is independent of a server session; server access remains verified', () => {
  assert.equal(mayUseComments('local', true, false, true, true, false, false), true);
  assert.equal(mayUseComments('local', true, false, false, true, true, true), false);
  assert.equal(mayUseComments('authorized', true, false, false, true, true, true), true);
  assert.equal(mayUseComments('authorized', true, false, false, true, false, true), false);
  assert.equal(mayUseComments('authorized', true, false, false, true, true, false), false);
  assert.equal(mayUseComments('authorized', true, false, true, true, true, true), false);
  for (const access of ['denied', 'loading']) assert.equal(mayUseComments(access, true, false, false, true, true, true), false);
  assert.equal(mayUseComments('local', false, false, true, true, false, false), false);
  assert.equal(mayUseComments('local', true, false, true, false, false, false), false);
  assert.equal(mayUseComments('local', true, true, true, true, false, false), false);
});

test('S3 catalogue: old server identities and deleted IDs cannot reappear as local boards', () => {
  const rows = [local('old-uuid'), local('board-legacy'), local('draft'), {...local('server-uuid'), storage: 'server'}, { ...local('old-local'), storage: undefined }, {...local('project-uuid'), storage: undefined, projectId:'p'}];
  assert.deepEqual(visibleLocalBoards(rows, new Set(['old-uuid']), new Set(['draft']), { 'old-local':'renamed' }).map(b => [b.id,b.name]), [['old-local','renamed']]);
});

test('S3 normalize list and direct GET: metadata and server timestamps use authoritative fields', () => {
  const board = normalizeServerBoard({ id:'board-x', name:'authoritative', project_id:'project-x', metadata_json:'{"settings":{"width":300,"height":100,"pixelRatio":2}}', created_at:'2026-12-01T00:00:00Z', updated_at:'2026-12-08T00:00:00Z' });
  assert.equal(board.name,'authoritative'); assert.equal(board.projectId,'project-x'); assert.equal(board.width,300); assert.equal(board.height,100); assert.equal(board.pixelRatio,2); assert.ok(board.updatedAt > board.createdAt);
  assert.equal(normalizeServerBoard(row('board-a')).projectId, undefined);
  assert.throws(() => normalizeServerBoard({ id:'demo', name:'fake' }));
});

test('Board deletion requires an explicit server grant, independent of role, metadata and move access', () => {
  const editor = { ...row('board-x'), accessRole: 'editor', canMove: false };
  assert.equal(normalizeServerBoard({ ...editor, canDelete: true }).canDelete, true);
  const owner = { ...editor, accessRole: 'owner', canMove: true, metadata: { canDelete: true } };
  for (const canDelete of [undefined, null, false, 'true', 'false', 1]) {
    assert.equal(normalizeServerBoard({ ...owner, canDelete }).canDelete, false);
  }
});

test('S3 catalogue: superseded responses cannot undo rename, delete or failure', () => {
  const catalogue = new ServerBoardCatalogue();
  const initial = catalogue.begin(); catalogue.resolve(initial, [remote('board-a','before')]);
  const renameRequest = catalogue.begin(); catalogue.upsert(remote('board-a','after'));
  assert.equal(catalogue.resolve(renameRequest,[remote('board-a','before')]),false);
  assert.equal(catalogue.current()[0].name,'after');
  const deleteRequest = catalogue.begin(); catalogue.remove('board-a');
  assert.equal(catalogue.resolve(deleteRequest,[remote('board-a','before')]),false);
  assert.deepEqual(catalogue.current(),[]);
  const newer = catalogue.begin(); assert.equal(catalogue.fail(deleteRequest), false);
  assert.equal(catalogue.resolve(newer,[remote('board-b','B')]),true);
});

test('S3 actual catalogue: initial stale cached server rows hidden; successful refresh uses DB list, failure hides remote only', async () => {
  localStorage.setItem('overdrive:server-boards', JSON.stringify([remote('cached-legacy','secret-old-name'), remote('board-old','old')]));
  localStorage.setItem('overdrive:boards',JSON.stringify([local('cached-legacy'),local('draft'), local('board-old')]));
  assert.deepEqual(ids(),['draft','demo']);
  respond = () => json({boards:[row('board-a','A')]});
  await refreshBoardsFromServer(); assert.deepEqual(ids(),['board-a','draft','demo']);
  assert.equal(localStorage.getItem('overdrive:server-boards'),JSON.stringify([remote('cached-legacy','secret-old-name'), remote('board-old','old')]));
  respond = () => json({},403); await assert.rejects(refreshBoardsFromServer(),/403/);
  assert.deepEqual(ids(),['draft','demo']);
  assert.equal(boardMode('cached-legacy',getBoards().find(b => b.id==='cached-legacy')),'server');
});

test('S3 actual CRUD: server rename/delete use PATCH/DELETE; errors preserve board; stale list cannot undo success', async () => {
  respond = () => json({boards:[row('board-a','before')]}); await refreshBoardsFromServer();
  let release;
  respond = (_url, options) => options.method === 'PATCH' ? json({id:'board-a',name:'after'}) : new Promise(resolve => {release = resolve;});
  const old = refreshBoardsFromServer(); await new Promise(resolve => setImmediate(resolve));
  await renameBoard(getBoards()[0],' after '); release(json({boards:[row('board-a','before')]})); await old;
  assert.equal(getBoards()[0].name,'after'); assert.equal(JSON.parse(calls.findLast(c => c.options.method==='PATCH').options.body).name,'after');
  respond = () => json({},503); await assert.rejects(deleteBoard(getBoards()[0]),/503/); assert.ok(ids().includes('board-a'));
  await assert.rejects(renameBoard(getBoards()[0],'new'),/503/); assert.equal(getBoards()[0].name,'after');
  respond = (_url, options) => options.method === 'DELETE' ? json({deleted:true}) : new Promise(resolve => {release = resolve;});
  const stale = refreshBoardsFromServer(); await new Promise(resolve => setImmediate(resolve));
  await deleteBoard(getBoards()[0]); release(json({boards:[row('board-a','before')]})); await stale;
  assert.ok(!ids().includes('board-a')); assert.equal(calls.findLast(c => c.options.method==='DELETE').url,'/backend/api/boards/board-a');
});

test('S3 actual local create/rename/delete remain browser-only and local import failure rolls back', async () => {
  const before = calls.length;
  const board = local('local-imported','imported');
  const doc = {id:board.id,nodes:[{id:'n',type:'manualTrigger'}],edges:[],groups:[]};
  await createLocalBoard(board, doc,'local import'); assert.ok(ids().includes(board.id));
  assert.deepEqual(await readLocalDocument(board.id),doc);
  await renameBoard(board,'local new'); assert.equal(getBoards().find(b=>b.id===board.id).name,'local new');
  await deleteBoard(board); assert.ok(!ids().includes(board.id)); assert.equal(calls.length,before);
  const failed = local('local-failed'); failKey='overdrive:boards';
  await assert.rejects(createLocalBoard(failed,{...doc,id:failed.id},'notice'),/quota/); failKey=undefined;
  assert.equal(await readLocalDocument(failed.id),undefined); assert.equal(localStorage.getItem('overdrive:board-import-notice:'+failed.id),null);
  assert.ok(!ids().includes(failed.id));
  assert.throws(()=>saveBoard(local('board-imposter')),/不可/);
});

test('S3 actual server import/create/GET/export: imports are new server boards, 404 never provides local graph', async () => {
  const id='board-new-import'; const graph={nodes:[],edges:[],groups:[]};
  respond=(url,options)=> {
    if(url.endsWith('/import')) return json({boardId:id,board:{project_id:null}},201);
    if(url.endsWith('/export')) return json({format:'overdrive.board',board:{name:'Imported'}});
    if(url.endsWith('/api/boards') && options.method==='POST') return json({boardId:'board-new-created',board:{project_id:null},moduleRevisions:{canvas:1,workflow:1}},201);
    return json({board:{id,name:'Imported',project_id:null,metadata_json:'{"settings":{"width":400}}'},graph,moduleRevisions:{canvas:1,workflow:1}});
  };
  const result=await importBoardJsonToServer(undefined, {format:'overdrive.board'});
  assert.equal(result.boardId,id); assert.equal(JSON.parse(calls.at(-1).options.body).targetProjectId,null);
  saveBoard(remote(id,'Imported')); localStorage.setItem('overdrive:board-import-notice:'+id,'server imported');
  assert.equal(boardMode(id,getBoards().find(b=>b.id===id)),'server');
  const opened=await fetchWorkflowDocument(id); assert.equal(opened.document.id,id); assert.equal(opened.board.width,400); assert.equal(opened.projectId,null);
  assert.equal((await exportBoardJsonFromServer(id,false)).board.name,'Imported');
  assert.equal((await createBoardOnServer({name:'Create',graph})).boardId,'board-new-created');
  respond=()=>json({},404); assert.equal(await fetchWorkflowDocument(id),null);
  respond=()=>json({},403); await assert.rejects(fetchWorkflowDocument(id),/403/);
  respond=()=>json({},503); await assert.rejects(createBoardOnServer({name:'fail'}),/503/); await assert.rejects(importBoardJsonToServer(undefined,{}),{key:'transferImportUnconfirmed'});
});

test('S3 actual list: confirmed write remains successful when browser cache is full', () => {
  failKey='overdrive:known-server-board-ids';
  try { saveBoard(remote('board-server-commit','Committed')); assert.ok(ids().includes('board-server-commit')); }
  finally { failKey=undefined; }
});

test('S23 transfer errors distinguish rejection from an unconfirmed import without leaking server messages', async () => {
  respond = () => json({ code: 'DUPLICATE_RESOURCE_NAME' }, 409);
  await assert.rejects(importBoardJsonToServer(undefined, {}), { key: 'duplicateResourceName' });

  const cases = [[401,'transferSessionExpired'],[403,'transferNotAllowed'],[404,'transferNotFound'],
    [409,'transferConflict'],[413,'transferImportTooLarge'],[429,'transferRateLimited'],
    [400,'transferImportRejected'],[422,'transferImportRejected'],[500,'transferImportUnconfirmed'],[503,'transferImportUnconfirmed']];
  for(const [status,key] of cases){
    respond=()=>json({error:'SQL driver credentials and private data'},status);
    await assert.rejects(importBoardJsonToServer(undefined,{}),{key});
    assert.ok(calls.at(-1).options.signal instanceof AbortSignal);
  }
  for(const value of [{},null,{boardId:'local-wrong'}]){
    respond=()=>json(value);
    await assert.rejects(importBoardJsonToServer(undefined,{}),{key:'transferImportUnconfirmed'});
  }
  respond=()=>new Response('<html>proxy failed</html>',{status:200});
  await assert.rejects(importBoardJsonToServer(undefined,{}),{key:'transferImportUnconfirmed'});
  await assert.rejects(exportBoardJsonFromServer('board-test',false),{key:'transferInvalidExport'});
  respond=()=>{throw new TypeError('connection lost with private information');};
  await assert.rejects(importBoardJsonToServer(undefined,{}),{key:'transferImportUnconfirmed'});
  await assert.rejects(exportBoardJsonFromServer('board-test',false),{key:'transferExportFailed'});
});

// S01: temporary errors preserve confirmed catalogue; authorization failures do not.
test('S01 transient list errors preserve confirmed rows, recovery and denial replace them', async () => {
  respond = () => json({boards:[row('board-s01','confirmed')]}); await refreshBoardsFromServer();
  respond = () => json({},503); await assert.rejects(refreshBoardsFromServer(), /503/);
  assert.ok(ids().includes('board-s01'));
  respond = () => { throw new TypeError('network unavailable'); }; await assert.rejects(refreshBoardsFromServer(), /network unavailable/);
  assert.ok(ids().includes('board-s01'));
  respond = () => json({},401); await assert.rejects(refreshBoardsFromServer(), /401/);
  assert.ok(!ids().includes('board-s01'));
  respond = () => json({boards:[row('board-s01','confirmed')]}); await refreshBoardsFromServer();
  respond = () => json({boards:[]}); await refreshBoardsFromServer(); assert.ok(!ids().includes('board-s01'));
});


test('S01 account switch and expired session cannot expose an old catalogue', async () => {
  const accountKey = 'overdrive:registered-account-id';
  const member = id => json({kind:'member',canCreateServer:true,devAvailable:false,personal:true,principalId:id});
  try {
    storage.set(accountKey,'s01-a'); sessionResponse = () => member('s01-a');
    respond = () => json({boards:[row('board-private-a')]}); await refreshBoardsFromServer();
    let release;
    respond = () => new Promise(resolve => {release = resolve;});
    const old = refreshBoardsFromServer(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof release,'function');
    storage.set(accountKey,'s01-b'); assert.ok(!ids().includes('board-private-a'));
    sessionResponse = () => member('s01-b'); respond = () => json({boards:[row('board-private-b')]}); await refreshBoardsFromServer();
    release(json({boards:[row('board-private-a')]})); await old;
    assert.ok(!ids().includes('board-private-a')); assert.ok(ids().includes('board-private-b'));
    sessionResponse = () => json({},403); await assert.rejects(refreshBoardsFromServer(), /403/);
    assert.ok(!ids().includes('board-private-b'));
    sessionResponse = () => member('s01-b'); respond = () => json({boards:[row('board-private-b')]}); await refreshBoardsFromServer();
    sessionResponse = () => json({kind:'local',canCreateServer:false,devAvailable:false,personal:true,principalId:null}); respond = () => json({},503);
    await assert.rejects(refreshBoardsFromServer(), /503/); assert.ok(!ids().includes('board-private-b'));
    sessionResponse = () => member('s01-a'); respond = () => json({boards:[row('board-private-a')]});
    await assert.rejects(refreshBoardsFromServer(), /登入身分已變更/); assert.ok(!ids().includes('board-private-a'));
  } finally { storage.delete(accountKey); sessionResponse = () => member('default'); respond = () => json({boards:[]}); await refreshBoardsFromServer(); }
});

test('S01 role normalization accepts only real role strings', () => {
  for (const role of ['owner','editor','viewer','guest-editor','guest-viewer']) assert.equal(normalizeServerBoard({...row('board-role'),accessRole:role}).accessRole,role);
  for (const role of [null,123,['owner'],{toString:()=> 'owner'},'admin']) assert.equal(normalizeServerBoard({...row('board-role'),accessRole:role}).accessRole,undefined);
});

test('S12 a timed-out catalogue read releases the refresh and retains the last confirmed list', async () => {
  respond = () => json({boards:[row('board-timeout','Confirmed')]});
  await refreshBoardsFromServer(true);
  const originalTimeout=AbortSignal.timeout;
  const controller=new AbortController();
  AbortSignal.timeout=()=>controller.signal;
  try {
    respond=(_url,{signal})=>new Promise((resolve,reject)=>{
      assert.equal(signal,controller.signal);
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      controller.abort(new DOMException('Synthetic read deadline','TimeoutError'));
    });
    await assert.rejects(refreshBoardsFromServer(true), {name:'TimeoutError'});
    assert.ok(getBoards().some(board=>board.id==='board-timeout'&&board.name==='Confirmed'));
  } finally {
    AbortSignal.timeout=originalTimeout;
  }
  respond=()=>json({boards:[row('board-timeout','Recovered')]});
  await refreshBoardsFromServer();
  assert.ok(getBoards().some(board=>board.id==='board-timeout'&&board.name==='Recovered'));
});
