import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import mysql from 'mysql2/promise';
import { localSettings } from './local-migration.mjs';
import { explain, startupPlan, stepLabel } from './local-plan.mjs';
import { schemaVersion } from '../../apps/api/src/schemaContract.js';

const guide = '操作說明請見 docs/DATABASE_MIGRATION_GUIDE.md';
const empty = '請先確認目標、讀取權限與資料庫名稱。只有確認是全新空庫，才依 docs/DATABASE_ARCHITECTURE.md 初始化。';
const stop = (...lines) => ({ ok:false, message:['[資料庫] 已停止啟動，未變更資料庫。', ...lines, guide].join('\n') });
const status = 'npm.cmd run db:status:local';

// Only display known version labels and names. Never echo driver errors, SQL,
// DDL, column defaults, credentials or arbitrary values from the ledger.
function newerVersion(recorded, expected) {
  const parts = value => /^V(\d+)\.(\d+)-S(\d+)(?:[- /]+(\d+))?$/.exec(value)?.slice(1).map(n => Number(n ?? 0));
  const actual = parts(recorded), target = parts(expected);
  if (!actual || !target) return false;
  const index = target.findIndex((n,i) => n !== actual[i]);
  return index !== -1 && actual[index] > target[index];
}

function difference({kind, table, from, to}) {
  const label = {table:'資料表', column:'欄位', index:'索引', foreignKey:'外鍵', check:'檢查約束'}[kind];
  const names = kind === 'table' ? [table] : [table, (from ?? to)?.name];
  if (!label || !names.every(name => typeof name==='string' && /^[a-z][a-z0-9_]{0,63}$/i.test(name))) return '有未登記的結構異動';
  return label+' '+names.join('.')+(!from ? ' 缺少' : !to ? ' 多出' : ' 定義不符');
}

export function startupMessage(plan, command) {
  const { mode, version, tables, expected, expectedTables, warnings, steps, identity } = plan;
  const target = '程式需要 '+expected+'（'+expectedTables+' 張表）';
  if (!tables) return stop('找不到可驗證的 overdrive 資料表。',empty);
  const current = '目前版本 '+(version ?? '無法辨識')+'（'+tables+' 張表）';
  // A current local Docker instance can have a mapped port. Mapping never
  // authorizes upgrading it via the host's local migration commands.
  if (mode === 'current' && !plan.serverBlocked) {
    return {ok:true, message:['[資料庫] 版本及結構檢查通過。'+current,...warnings].join('\n')};
  }
  if (warnings.length) return stop(current, target, ...warnings, '請先核對本機 MySQL 實例與設定，再重新啟動。');
  if (mode !== 'outdated') {
    if (newerVersion(plan.recorded,expected)) {
      return stop('資料庫版本 '+plan.recorded+' 比程式新。',target,'請核對 Git 分支並取得相容的程式版本，勿降版或覆蓋資料庫。');
    }
    return stop(current,target,plan.reason,...plan.differences.slice(0,6).map(difference),
      version ? '請核對結構與授權，勿手改版本或清空資料。' : '請核對程式版本，資料庫可能較新。請勿自行套用更新。',
      '請將檢查結果交給維護者確認。');
  }
  const retry = command === 'dev:cloudflare' ? 'dev:cloudflare' : 'dev:local';
  return stop('OVERDRIVE 資料庫需要更新。', current, target,
    ...steps.flatMap(step => ['修訂 '+stepLabel(step), ...step.changes.map(explain)]),
    '請在專案根目錄依序操作，請勿清空資料庫或重新匯入初始化 SQL。',
    '1. 唯讀檢查狀態，確認連接埠 '+identity.port+' 及 UUID '+identity.uuid+' 一致。',
    '   '+status,
    '2. 僅限本人個人開發庫且顯示待更新時繼續。停止 API、Worker、協作服務與其他寫入，關閉 Workbench。',
    '3. 手動執行更新。核對後輸入 UUID 最後 6 碼，完成專案外備份及還原演練後，再輸入 y 確認。',
    '   npm.cmd run db:update',
    '4. 再次檢查狀態，確認已是目前版本。',
    '   '+status,
    '5. 重新啟動專案。',
    '   npm.cmd run '+retry);
}

export function startupError(error) {
  switch (error.code) {
    case 'ECONNREFUSED': case 'ETIMEDOUT': case 'ECONNRESET': case 'PROTOCOL_CONNECTION_LOST':
      return stop('無法連線至本機 MySQL。請啟動 MySQL 8.4 服務，核對 .env 的主機與連接埠後重試。');
    case 'ER_ACCESS_DENIED_ERROR':
      return stop('MySQL 登入失敗。請核對 .env 的 MYSQL_USER、MYSQL_PASSWORD 或密碼檔案與帳號授權。');
    case 'ER_DBACCESS_DENIED_ERROR': case 'ER_TABLEACCESS_DENIED_ERROR': case 'ER_COLUMNACCESS_DENIED_ERROR':
      return stop('帳號權限不足，無法檢查 overdrive。請聯絡維護者核對讀取權限。');
    case 'ER_BAD_DB_ERROR': return stop('找不到 overdrive 資料庫。',empty);
  }
  if (error.message === 'MySQL 8.4 is required.') return stop('本專案需要 MySQL 8.4，請核對伺服器版本。');
  if (error.message?.startsWith('實例 UUID')) return stop('實例 UUID 與設定不符，請先核對本機 MySQL 及 MYSQL_LOCAL_SERVER_UUID。');
  return stop('無法驗證 '+schemaVersion+' 結構。請檢查程式版本與資料庫設定，並聯絡維護者。');
}

export async function checkStartup(env, command, file = {}) {
  let settings;
  try {
    // Both API processes load the root .env with shell values taking precedence.
    // Keep the password file priority used by createMysqlPoolOptions.
    const passwordFile = env.MYSQL_PASSWORD_FILE || file.MYSQL_PASSWORD_FILE;
    if (passwordFile && !env.MYSQL_PASSWORD_FILE && env.MYSQL_USER && env.MYSQL_USER !== (file.MYSQL_USER || 'overdrive_app')) {
      throw Error('Credential target mismatch');
    }
    settings = localSettings({MYSQL_USER:'overdrive_app', ...file}, {...env, MYSQL_PASSWORD_FILE:passwordFile});
  } catch {
    return stop('請核對 .env、終端及啟動參數。僅支援本機開發庫 127.0.0.1/overdrive，連接埠、UUID 與憑證設定須一致。');
  }
  const {options,uuid} = settings;
  try {
    const db = await mysql.createConnection(options);
    try {
      await db.query('SET SESSION TRANSACTION READ ONLY');
      const plan = await startupPlan(db, {port:options.port,uuid});
      return startupMessage(plan,command);
    } finally { await db.end(); }
  } catch (error) { return startupError(error); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const path = new URL('../../.env',import.meta.url);
    const file = existsSync(path) ? parseEnv(readFileSync(path,'utf8')) : {};
    const result = await checkStartup(process.env,process.argv[2],file);
    console.log(result.message);
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.log(stop('無法讀取專案設定，請確認 .env 及檔案權限。').message);
    process.exitCode = 1;
  }
}
