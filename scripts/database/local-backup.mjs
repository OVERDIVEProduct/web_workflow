import {spawn, execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, existsSync, realpathSync} from 'node:fs';
import {mkdir, mkdtemp, open, rm, unlink, writeFile, readdir, readFile, lstat} from 'node:fs/promises';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {homedir, tmpdir} from 'node:os';
import {basename, dirname, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import mysql from 'mysql2/promise';
import {ident} from './db-plan.mjs';

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const windows = process.platform === 'win32';
const native = name => name + (windows ? '.exe' : '');
const host = '127.0.0.1';
const database = 'overdrive';

export function tools84() {
  const base = process.env.OVERDRIVE_MYSQL_BIN || (windows ?
    join(process.env.ProgramFiles || 'C:/Program Files','MySQL','MySQL Server 8.4','bin') : '');
  const tools = {};
  for (const name of ['mysqld','mysql','mysqldump']) {
    const file = base && existsSync(join(base,native(name))) ? join(base,native(name)) : native(name);
    try {
      const version = execFileSync(file,['--no-defaults','--version'],{windowsHide:true,encoding:'utf8',stdio:'pipe',timeout:8000});
      if (!/\b8\.4\.\d+/.test(version)) throw Error();
    } catch {
      throw Error('找不到 MySQL 8.4 的 '+name+'，請確認安裝或設定 OVERDRIVE_MYSQL_BIN。');
    }
    tools[name] = file;
  }
  return tools;
}

function start(file,args,{password,input,output}={}) {
  const env = {PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, TEMP:tmpdir(), TMP:tmpdir()};
  if (password) env.MYSQL_PWD = password;
  const child = spawn(file,args,{windowsHide:true,env,stdio:[input ?? 'ignore',output ?? 'ignore','ignore']});
  const done = new Promise(resolve => {
    child.once('error',()=>resolve(-1));
    child.once('close',code=>resolve(code));
  });
  return {child,done};
}

async function command(file,args,options,action) {
  const {child,done} = start(file,args,options);
  const timeout = setTimeout(()=>child.kill(), 10*60_000);
  try {
    if (await done !== 0) throw Error(action+'失敗，請檢查 MySQL 工具、權限、TLS 及磁碟空間。');
  } finally { clearTimeout(timeout); }
}

async function freePort() {
  const socket = createServer().listen(0,host);
  await once(socket,'listening');
  const port = socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  if (port === 3306) throw Error('無法取得隔離埠。');
  return port;
}

const client = (port,user) => ['--no-defaults','--no-login-paths','--protocol=TCP','--host='+host,
  '--port='+port,'--user='+user,'--default-character-set=utf8mb4','--ssl-mode=REQUIRED'];

// A second mysqld, not a second schema on the developer's server. Only ever remove our own private directory.
export async function withTemporaryMysql(tools, callback) {
  const base = realpathSync(tmpdir());
  const dir = await mkdtemp(join(base,'overdrive-migration-'));
  const data = join(dir,'data'), init = join(dir,'init.sql');
  const port = await freePort(), password = randomUUID()+'Aa1!';
  const args = ['--no-defaults','--datadir='+data,'--mysqlx=0','--skip-log-bin',
    '--innodb-buffer-pool-size=64M','--local-infile=0','--secure-file-priv=NULL'];
  let proc, db, verified = false;
  try {
    await command(tools.mysqld,[...args,'--initialize-insecure'],{},'初始化隔離實例');
    await writeFile(init, "ALTER USER 'root'@'localhost' IDENTIFIED BY '"+password+"';\n",
      {flag:'wx',mode:0o600});
    proc = start(tools.mysqld,[...args,'--bind-address='+host,'--port='+port,'--init-file='+init,'--console',
      ...(windows ? ['--no-monitor'] : [])]);
    const options = {host,port,user:'root',password,database,allowPublicKeyRetrieval:true,
      charset:'utf8mb4',multipleStatements:false,connectTimeout:2000};
    for (let i=0;i<150 && proc.child.exitCode===null;i++) {
      try {
        db = await mysql.createConnection({...options,database:undefined});
        break;
      } catch { await wait(200); }
    }
    if (!db) throw Error('隔離 MySQL 未就緒，原資料庫未套用變更。');
    await unlink(init);
    const [[server]] = await db.query('SELECT @@datadir AS dir, @@port AS port, @@server_uuid AS uuid, VERSION() AS version');
    if (server.port !== port || !/^8\.4\./.test(server.version) ||
        realpathSync(server.dir) !== realpathSync(data)) throw Error('隔離實例身分不符。');
    verified = true;
    await db.query('CREATE DATABASE overdrive CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await db.query('USE overdrive');
    await db.query("SET time_zone='+00:00'");
    return await callback({db,options,uuid:server.uuid,scratch:dir});
  } finally {
    if (db) {
      if (verified) await db.query('SHUTDOWN').catch(()=>{});
      await db.end().catch(()=>{});
    }
    if (proc) {
      // Only signal the child we started, never a service discovered by name or port.
      const timeout = setTimeout(()=>proc.child.kill(), 12_000);
      try { await proc.done; } finally { clearTimeout(timeout); }
    }
    if (dirname(dir) === base && basename(dir).startsWith('overdrive-migration-') && realpathSync(dir) === dir) {
      await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:250});
    }
  }
}

export async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function saveRecord(dir,name,value) {
  await writeFile(join(dir,name), JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
}

export async function backup(tools,options,receipt,base = join(homedir(),'OVERDRIVE-backups')) {
  const outside = path => {
    const rel = relative(root,path);
    if (!rel.startsWith('..'+sep) && rel !== '..' && !/^[a-z]:/i.test(rel)) throw Error('備份目錄必須在專案外。');
  };
  outside(resolve(base));
  await mkdir(base,{recursive:true,mode:0o700});
  outside(realpathSync(base));
  const dir = await mkdtemp(join(realpathSync(base),new Date().toISOString().replace(/[:.]/g,'-')+'-'));
  const file = join(dir,'overdrive.sql');
  const output = await open(file,'wx',0o600);
  try {
    // The preflight rejects routines, triggers, events, views and non-InnoDB tables.
    await command(tools.mysqldump,[...client(options.port,options.user),
      '--single-transaction','--hex-blob','--order-by-primary','--no-tablespaces','--set-gtid-purged=OFF',
      '--skip-add-drop-table','--skip-triggers','--skip-add-locks','--skip-dump-date',database],
      {output:output.fd,password:options.password},'完整備份');
    await output.sync();
    if (!(await output.stat()).size) throw Error('備份檔為空。');
  } finally { await output.close(); }
  const sha256 = await fileDigest(file);
  await saveRecord(dir,'backup.receipt.json',{...receipt,sha256});
  return {dir,file,sha256};
}

// The restore target is always created here; the caller cannot supply the destination.
export async function rehearse(tools,copy,callback) {
  return withTemporaryMysql(tools,async ({db,options,uuid})=>{
    if (await fileDigest(copy.file)!==copy.sha256) throw Error('備份內容在還原前已改變。');
    const input = await open(copy.file,'r');
    try {
      await command(tools.mysql,[...client(options.port,options.user),'--binary-mode','--local-infile=0',database],
        {input:input.fd,password:options.password},'隔離還原');
    } finally { await input.close(); }
    return callback(db,uuid);
  });
}

// Compare every original field including binary Yjs updates. Stream fixed-size row digests in primary-key order.
export async function dataProof(db,contract,renames=[]) {
  const proof = {};
  for (const table of contract.tables) {
    const renamed = name => ident(renames.find(r=>r.table===table.name && r.from===name)?.to ?? name);
    const fields = table.columns.map(c => `IFNULL(SHA2(CAST(${renamed(c.name)} AS BINARY),256),'NULL')`);
    const order = table.indexes.find(i=>i.name==='PRIMARY').columns.map(renamed).join(',');
    const sql = `SELECT SHA2(CONCAT_WS(',',${fields.join(',')}),256) AS fingerprint FROM ${ident(table.name)} ORDER BY ${order}`;
    const stream = db.connection.query(sql).stream({highWaterMark:64});
    const hash = createHash('sha256');
    let count = 0;
    for await (const row of stream) {
      if (!row.fingerprint) throw Error('資料校驗失敗。');
      hash.update(row.fingerprint);
      count++;
    }
    proof[table.name] = {count,sha256:hash.digest('hex')};
  }
  return proof;
}

export function compareProof(before,after,{allowLedgerChange=false}={}) {
  for (const [name,original] of Object.entries(before)) {
    if (allowLedgerChange && name==='schema_migrations') continue;
    const current = after[name];
    if (original.count !== current?.count || original.sha256 !== current.sha256) {
      throw Error('資料筆數或內容已變動，請停寫並核對 '+name+'。');
    }
  }
}

// Retire only completed backups belonging to this exact instance.
export async function pruneBackups(currentDir,target) {
  const current = resolve(currentDir), base = dirname(current);
  if (realpathSync(base)!==base || realpathSync(current)!==current) throw Error('備份路徑不符。');
  const record = async dir => {
    const names = ['overdrive.sql','backup.receipt.json','restore.receipt.json','applied.receipt.json'];
    const entries = await readdir(dir);
    if (entries.length!==names.length || entries.some(n=>!names.includes(n))) throw Error('未知備份內容。');
    for (const name of names) {
      const stat = await lstat(join(dir,name));
      if (!stat.isFile() || stat.isSymbolicLink()) throw Error('備份包含非一般檔案。');
    }
    const [backup,restore,applied] = await Promise.all(names.slice(1).map(n=>readFile(join(dir,n),'utf8').then(JSON.parse)));
    const same = t => t?.uuid===target.uuid && t.port===target.port && t.database===target.database;
    if (!same(backup.target) || !same(applied.target) || !backup.planId ||
        [restore,applied].some(r=>r.planId!==backup.planId || r.sha256!==backup.sha256) ||
        !Number.isFinite(Date.parse(backup.createdAt)) || !Number.isFinite(Date.parse(applied.finishedAt)) ||
        await fileDigest(join(dir,'overdrive.sql'))!==backup.sha256) throw Error('備份紀錄不符。');
    return backup;
  };
  const latest = await record(current);
  let removed = 0;
  for (const entry of await readdir(base,{withFileTypes:true})) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !/^\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-zA-Z0-9_-]+$/.test(entry.name)) continue;
    const dir = resolve(base,entry.name);
    if (dir===current || dirname(dir)!==base || realpathSync(dir)!==dir) continue;
    let old;
    try { old = await record(dir); } catch { continue; }
    if (Date.parse(old.createdAt)>=Date.parse(latest.createdAt)) continue;
    // Absolute target and real path are verified inside this backup parent before recursive removal.
    await rm(dir,{recursive:true});
    removed++;
  }
  return removed;
}
