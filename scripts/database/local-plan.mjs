import { hostname } from 'node:os';
import { schemaContract, schemaVersion, schemaChecksum, assertSchemaStructure } from '../../apps/api/src/schemaContract.js';
import { assertForeignKeyData, describe, targetIdentity } from './db-plan.mjs';
import { digest, localSteps, onboardingId, verifyMigrationManifest } from './migration-manifest.mjs';
import { compareSchemas, inspectImpact, readInventory } from './schema-diff.mjs';

export function routeFor(ledger, steps) {
  if (ledger.length !== 1 || ledger[0].version !== schemaVersion) return null;
  const checksum = ledger[0].checksum;
  if (checksum === schemaChecksum) return [];
  const alternative = steps.findIndex(s => s.alternative && s.alternative.from === checksum);
  if (alternative >= 0) return [steps[alternative].alternative, ...steps.slice(alternative+1)];
  const i = steps.findIndex(s => s.from === checksum);
  return i < 0 ? null : steps.slice(i);
}

export function classify(changes) {
  if (changes.some(c => c.level === 'high' || c.review || c.impact?.tooLong || c.impact?.outOfRange ||
      c.impact?.duplicateGroups || c.impact?.orphans || (c.to?.nullable === false && c.impact?.nullCount))) return 'high';
  return changes.some(c => c.level === 'medium') ? 'medium' : 'low';
}

export const localPlan = (db, target) => inspectLocal(db, target, false);

// A launch preview checks structure only. Never issue an executable plan or
// scan business data here. Status and migration still require the full checks.
export const startupPlan = (db, target) => inspectLocal(db, target, true);

async function inspectLocal(db, {port, uuid}, preview) {
  const steps = localSteps(verifyMigrationManifest());
  const state = await describe(db, 'overdrive');
  const identity = targetIdentity(state);
  const [[server]] = await db.query('SELECT @@hostname AS host, @@read_only AS ro, @@foreign_key_checks AS checksEnabled');
  if (uuid && uuid.toLowerCase() !== identity.uuid.toLowerCase()) throw Error('實例 UUID 與指定目標不同，已停止。');
  const warnings = [];
  if (identity.port !== port || server.host.toLowerCase() !== hostname().toLowerCase()) {
    warnings.push('主機名或連接埠不符，容器映射及轉送僅可檢查');
  }
  if (server.ro || !server.checksEnabled) warnings.push('伺服器唯讀或外鍵檢查未啟用');
  const result = {
    identity, mysql:state.server.mysql, warnings,
    tables:state.tables.length, columns:state.metadata.length, checksum:state.ledger.length===1 ? state.ledger[0].checksum : null,
    steps:[], differences:[],
  };
  if (preview) {
    result.serverBlocked = Boolean(server.ro || !server.checksEnabled);
    result.expected = schemaVersion+' / '+steps.at(-1).revision;
    result.expectedTables = schemaContract.tables.length;
    result.recorded = state.ledger.length === 1 ? state.ledger[0].version : null;
  } else result.fingerprint = digest(JSON.stringify(state));
  const block = reason => ({...result, mode:'blocked', reason});
  if (!state.exists || !state.tables.length) return block('找不到可驗證的既有 overdrive。請先確認連線及權限，全新空庫另走初始化流程。');
  const [events] = await db.query('SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA=DATABASE()');
  if (state.tables.some(t => t.type !== 'BASE TABLE') || state.routines.length || state.triggers.length || events.length) {
    return block('有檢視表、程序、觸發器或事件，請先排除中斷的升級或未登記物件。');
  }
  const inventory = await readInventory(db,state);
  result.foreignKeys = inventory.tables.reduce((n,t) => n + t.foreignKeys.length,0);
  const route = routeFor(state.ledger,steps);
  if (route) {
    const position = steps.length - route.length;
    result.version = route[0]?.legacySharing ? schemaVersion+' / 舊 S22 014（未含導覽）'
      : schemaVersion + (position ? ' / '+steps[position-1].revision : ' / '+steps[0].revision+' 之前');
  }
  // MySQL commits ALTER implicitly. Only resume the exact, verified result
  // of the one-column onboarding change with its original source ledger.
  if (route?.[0]?.id === onboardingId && !compareSchemas(inventory,route[0].after).length) {
    route[0] = {...route[0], resume:true, before:route[0].after};
  }
  const source = route?.[0]?.before ?? schemaContract;
  result.differences = compareSchemas(inventory,source);
  if (!preview) await inspectImpact(db,inventory,result.differences);
  if (!route) return block('版本紀錄不唯一或校驗碼未知。列出與目標的差異僅供診斷，禁止自動套用。');
  if (result.differences.length) return block('實際結構不符已登記的來源版本，請核對手動修改或部分升級。');
  await assertSchemaStructure(db,{contract:source});
  if (!preview) await assertForeignKeyData(db,source);
  result.source = source;
  for (const step of route) {
    const changes = compareSchemas(step.before,step.after,step.renames);
    if (!preview) await inspectImpact(db,inventory,changes);
    result.steps.push({...step,changes});
  }
  result.risk = classify(result.steps.flatMap(s=>s.changes));
  if (result.risk === 'high') return block('有高風險或資料不相容的變更，需要另外審核與移轉，沒有強制套用選項。');
  if (preview) return {...result, mode:route.length ? 'outdated' : 'current'};
  const approval = result.steps.map(s => [s.id,s.sha256,s.from,s.to,s.renames,s.changes,s.resume]);
  result.id = digest(JSON.stringify([result.fingerprint,identity,approval]));
  return {...result, mode:route.length ? 'ready' : 'current'};
}

const kinds = {table:'資料表',column:'欄位',foreignKey:'外鍵',index:'索引',check:'檢查約束'};
const actions = {add:'新增',drop:'移除',alter:'修改',rename:'改名',reorder:'順序變更'};
const levels = {low:'低',medium:'中',high:'高'};
const metrics = {rowCount:'總列數',nonNull:'有值',nullCount:'空值',tooLong:'過長',outOfRange:'超出範圍',duplicateGroups:'重複群組',orphans:'孤兒列'};
export function explain(change) {
  const {kind,action,table,level,from,to,impact,references,dependencies,review} = change;
  const describe = field => {
    if (kind === 'table') return field.name+' ('+field.columns.length+' 欄)';
    const name = table+'.'+field.name;
    if (kind === 'column') return name+' '+field.type+(field.nullable ? ' NULL' : ' NOT NULL');
    if (kind === 'index') return name+(field.unique ? ' UNIQUE' : '')+' ('+field.columns.join(',')+')';
    if (kind === 'foreignKey') return name+' ('+field.columns.join(',')+') → '+field.table+
      ' ('+field.refColumns.join(',')+') ON DELETE '+field.delete+' ON UPDATE '+(field.update ?? 'RESTRICT');
    return name;
  };
  const names = [from,to].filter(Boolean).map(describe).join(' → ');
  const counts = Object.entries(impact ?? {}).map(([k,v])=>metrics[k]+' '+v);
  if (from && to) {
    if (from.default !== to.default) counts.push('預設值變更');
    if (from.collation !== to.collation) counts.push('排序規則變更');
    if (kind==='column' && (from.extra !== to.extra || from.expression !== to.expression)) counts.push('欄位屬性需核對');
  }
  if (dependencies?.length) counts.push('相關索引或外鍵 '+dependencies.join(', '));
  if (references?.length) counts.push('被引用 '+references.join(', '));
  if (review) counts.push(review);
  return '  ['+levels[level]+'風險] '+actions[action]+kinds[kind]+' '+names+' '+counts.join('，');
}

export function printPlan(plan, log) {
  const {identity,mode,steps,warnings} = plan;
  log('MySQL '+plan.mysql+'　127.0.0.1（伺服器埠 '+identity.port+'）/'+identity.database+'　UUID '+identity.uuid);
  if (plan.version) log('版本紀錄　'+plan.version);
  log(plan.tables+' 表 / '+plan.columns+' 欄 / '+(plan.foreignKeys ?? '未檢查')+' 外鍵　契約 '+(plan.checksum ?? '無法辨識'));
  for (const text of warnings) log('注意　'+text);
  for (const change of plan.differences) log(explain(change));
  for (const step of steps) {
    log(stepLabel(step)+'　'+step.id+'　'+step.before.tables.length+' 表 → '+step.after.tables.length+' 表');
    for (const change of step.changes) log(explain(change));
  }
  if (mode === 'blocked') log('停止　'+plan.reason);
  if (mode === 'current') log('已是目前版本，結構與外鍵資料檢查通過，無須變更。');
  if (mode === 'ready') log('待更新　'+steps.map(stepLabel).join(' → ')+'　計畫 '+plan.id.slice(0,16));
}

export function stepLabel(step) {
  const label = step.legacySharing ? '015（舊 S22 補齊新手導覽）' : step.revision;
  return step.resume ? label+'（欄位已存在，僅補登版本）' : label;
}
