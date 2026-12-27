import { assertSchemaStructure, schemaVersion } from '../../apps/api/src/schemaContract.js';
import { onboardingId, verifiedSql } from './migration-manifest.mjs';
import { localPlan, printPlan, stepLabel } from './local-plan.mjs';
import { backup, pruneBackups, compareProof, dataProof, fileDigest, rehearse, saveRecord, tools84 } from './local-backup.mjs';

// Keep the lock on the same connection. The released onboarding migration
// is one exact ALTER, not a procedure. Other raw DDL is never accepted.
// Don't split the procedure body at semicolons or pass a user-selected file to a shell.
export function statementsFor(step) {
  const sql = verifiedSql(step).trim().replace(/^(?:--[^\n]*\n)+/,'');
  if (step.id === onboardingId) {
    if (step.revision !== '014' || sql !== 'ALTER TABLE user_accounts ADD COLUMN onboarding_stage VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL;') {
      throw Error('不支援的導覽 Migration 格式。');
    }
    return step.resume ? [] : [sql];
  }
  const match = /^SET NAMES utf8mb4;\nDELIMITER \$\$\n(CREATE PROCEDURE (overdrive_s14_[a-z_]+_(\d+))\(\) SQL SECURITY INVOKER\nBEGIN\n[\s\S]+\nEND)\$\$\nDELIMITER ;\nCALL \2\(\);\nDROP PROCEDURE \2;$/.exec(sql);
  if (!match || match[3] !== step.revision || !match[1].includes(step.from) || !match[1].includes(step.to)
      || /\b(?:DROP\s+(?:TABLE|DATABASE|COLUMN)|TRUNCATE|DELETE\s+FROM|PREPARE|EXECUTE|LOAD\s+DATA)\b/i.test(match[1])) {
    throw Error('不支援的本機 Migration 格式，請另行審核 '+step.id+'。');
  }
  return ['SET NAMES utf8mb4',match[1],'CALL '+match[2]+'()','DROP PROCEDURE '+match[2]];
}

async function requireMaintenanceAccess(db, steps) {
  const [rows] = await db.query('SHOW GRANTS');
  const granted = new Set();
  for (const row of rows) {
    const match = /^GRANT (.+?) ON (?:\*|`?overdrive`?)\.\* TO /i.exec(Object.values(row)[0]);
    if (match) for (const name of match[1].split(', ')) granted.add(name);
  }
  const needed = ['SELECT','CREATE','REFERENCES','UPDATE','CREATE ROUTINE','ALTER ROUTINE','EXECUTE','TRIGGER','EVENT'];
  if (steps.some(s => s.id === onboardingId && !s.resume)) needed.push('ALTER');
  if (!granted.has('ALL PRIVILEGES') && needed.some(name=>!granted.has(name))) {
    throw Error('無法確認完整中繼資料及升級權限。請使用本人本機的維護帳號，勿擴大 API 帳號權限。');
  }
}

async function requireStoppedWriters(db) {
  const [[row]] = await db.query("SELECT IS_USED_LOCK('overdrive:schema')=CONNECTION_ID() AS ownsLock");
  if (!row.ownsLock) throw Error('已失去結構鎖。');
  const [others] = await db.query("SELECT ID FROM information_schema.PROCESSLIST WHERE DB=DATABASE() AND ID<>CONNECTION_ID() LIMIT 1");
  if (others.length) throw Error('仍有其他連線使用 overdrive。請先關閉 API、Worker、Workbench 與其他寫入來源。');
}

async function samePlan(db,target,expected) {
  const latest = await localPlan(db,target);
  if (latest.id !== expected.id || latest.warnings.length) throw Error('實例、結構或升級計畫已變更，請重新檢查。');
}

async function applySteps(db, target, plan, originalData, progress) {
  let proof = originalData;
  for (const step of plan.steps) {
    const statements = statementsFor(step);
    await requireStoppedWriters(db);
    progress(stepLabel(step));
    for (const statement of statements) await db.query(statement);
    if (step.id === onboardingId) {
      await assertSchemaStructure(db,{contract:step.after});
      await requireStoppedWriters(db);
      const [updated] = await db.execute(
        'UPDATE schema_migrations SET checksum=UNHEX(?),applied_at=CURRENT_TIMESTAMP(3) WHERE version=? AND checksum=UNHEX(?)',
        [step.to, schemaVersion, step.from],
      );
      if (updated.affectedRows !== 1) throw Error('導覽版本紀錄已變更，停止升級。');
    }
    const check = await localPlan(db,target);
    if (check.mode === 'blocked' || check.checksum !== step.to || check.warnings.length) {
      throw Error('升級後的契約或資料檢查失敗，已停止於 '+step.revision+'。');
    }
    const projection = await dataProof(db,step.before,step.renames);
    compareProof(proof,projection,{allowLedgerChange:true});
    proof = await dataProof(db,step.after);
    for (const change of step.changes) {
      if (change.kind==='table' && change.action==='add' && proof[change.table].count !== 0) {
        throw Error('新增資料表含有非預期資料，請人工檢查。');
      }
    }
  }
  return proof;
}

async function withSchemaLock(db, work) {
  const [[row]] = await db.query("SELECT GET_LOCK('overdrive:schema',0) AS acquired");
  if (row.acquired !== 1) throw Error('結構鎖已被占用，請確認沒有其他升級程序。');
  try { return await work(); }
  finally { await db.query("DO RELEASE_LOCK('overdrive:schema')"); }
}

function printLaunchOptions(log) {
  log([
    '',
    '在專案根目錄擇一啟動 OVERDRIVE / Choose one mode from the project root',
    '  1. 本機開發 / Local development',
    '     npm run dev:local',
    '     預設網址 / Default URL  http://127.0.0.1:5173/',
    '  2. Cloudflare 公開連線 / Public access via Cloudflare',
    '     npm run dev:cloudflare',
    '     開啟終端機顯示的 Frontend HTTPS 網址 / Open the HTTPS URL shown under Frontend.',
    '     關閉 Cloudflare / Stop Cloudflare  npm run stop:cloudflare',
  ].join('\n'));
}

export async function runLocal(db, options, {operation, uuid, confirm, log=console.log, backupBase}) {
  if (!['status','migrate'].includes(operation) || options.host!=='127.0.0.1' || options.database!=='overdrive' ||
      !Number.isInteger(options.port) || options.port<1024 || options.port>65535 || options.socketPath || options.multipleStatements) {
    throw Error('只支援指定的本機 overdrive 連線。');
  }
  await db.query("SET SESSION time_zone='+00:00'");
  const plan = await localPlan(db,{port:options.port,uuid});
  printPlan(plan,log);
  if (operation==='status') return plan.mode;
  if (plan.mode!=='ready') {
    if (plan.mode==='current' && !plan.warnings.length) printLaunchOptions(log);
    return plan.mode;
  }
  if (plan.warnings.length) throw Error('此連線僅允許檢查。');
  await requireMaintenanceAccess(db,plan.steps);
  for (const step of plan.steps) statementsFor(step);
  const target = plan.identity;
  if (!await confirm('請核對上方連線目標與 UUID，確認這是自己的個人開發庫，並關閉 API、Worker、Workbench 等連線。已完成並開始備份與隔離演練？','y')) return 'cancelled';
  if (plan.risk==='medium' && !await confirm('已核對欄位修改、相依程式及資料影響，繼續演練？','y')) return 'cancelled';
  const tools = tools84();
  const result = await withSchemaLock(db,async()=>{
    await samePlan(db,target,plan);
    await requireStoppedWriters(db);
    const before = await dataProof(db,plan.source);
    const steps = plan.steps.map(({id,sha256,from,to})=>({id,sha256,from,to}));
    const receipt = {target,steps,planId:plan.id,createdAt:new Date().toISOString(),before};
    const copy = await backup(tools,options,receipt,backupBase);
    log('備份位置　'+copy.dir);
    let applying = null;
    try {
      const verified = await rehearse(tools,copy,async (temp,uuid)=>{
        if (uuid===target.uuid) throw Error('隔離還原的實例識別碼相同。');
        const [[{port}]] = await temp.query('SELECT @@port AS port');
        const isolated = {port,uuid};
        const restored = await localPlan(temp,isolated);
        if (restored.mode!=='ready' || restored.checksum!==plan.checksum || restored.warnings.length ||
            JSON.stringify(restored.steps.map(s=>s.sha256))!==JSON.stringify(steps.map(s=>s.sha256))) {
          throw Error('備份還原後版本或結構不符。');
        }
        compareProof(before,await dataProof(temp,plan.source));
        const after = await withSchemaLock(temp,()=>applySteps(temp,isolated,plan,before,rev=>log('隔離演練　'+rev)));
        return {uuid,after};
      });
      await saveRecord(copy.dir,'restore.receipt.json',{...verified,planId:plan.id,sha256:copy.sha256});
      log('隔離還原、逐版升級、外鍵及原資料校驗通過。');
      if (!await confirm('將更新以上個人開發庫，MySQL 結構變更無法整批回滾。確定套用？','y')) return 'cancelled';
      if (await fileDigest(copy.file)!==copy.sha256) throw Error('備份檔內容已變更。');
      await samePlan(db,target,plan);
      compareProof(before,await dataProof(db,plan.source));
      const after = await applySteps(db,target,plan,before,rev=>{
        applying = rev;
        log('套用　'+rev);
      });
      compareProof(verified.after,after,{allowLedgerChange:true});
      await saveRecord(copy.dir,'applied.receipt.json',{target,steps,planId:plan.id,sha256:copy.sha256,after,finishedAt:new Date().toISOString()});
      log('升級完成，契約、外鍵與原資料校驗通過。');
      try {
        const removed = await pruneBackups(copy.dir,target);
        log('保留最新 1 份成功備份，已清理 '+removed+' 份同一資料庫的舊成功備份。');
      } catch {
        log('升級已成功，但舊備份未能全部清理；最新備份已保留。');
      }
      return 'applied';
    } catch (err) {
      log(applying ? '已進入 '+applying+'，請維持停寫並保留備份，先查狀態。勿清庫、重跑初始化或手改版本。'
        : '尚未在原庫執行升級。');
      throw err;
    }
  });
  if (result==='applied') {
    log('請先用應用帳號複查，確認 UUID 相同且已是目前版本。');
    log('First verify the same UUID and current version with the application account.');
    log('  npm run db:status:local');
    printLaunchOptions(log);
  }
  return result;
}
