import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import mysql from 'mysql2/promise';
import { createMysqlPoolOptions } from '../../apps/api/src/mysqlConfig.js';
import { runLocal } from './local-upgrade.mjs';

const help = '請在專案根目錄執行 npm.cmd run db:status:local（唯讀）。確認個人開發庫並停寫後，執行 npm.cmd run db:update。';
const envFile = new URL('../../.env',import.meta.url);

export function localSettings(file={},shell={}) {
  for (const source of [file,shell]) {
    if (/^(prod|production)$/i.test(source.NODE_ENV?.trim()) ||
        source.MYSQL_HOST && source.MYSQL_HOST!=='127.0.0.1' ||
        source.MYSQL_DATABASE && source.MYSQL_DATABASE!=='overdrive' ||
        source.MYSQL_PORT && (!/^\d+$/.test(source.MYSQL_PORT) || +source.MYSQL_PORT<1024 || +source.MYSQL_PORT>65535) ||
        source.MYSQL_SOCKET || source.MYSQL_SOCKET_PATH) {
      throw Error('僅允許本機開發環境的 127.0.0.1 與 overdrive，請檢查 .env 和目前終端設定。');
    }
  }
  for (const key of ['MYSQL_PORT','MYSQL_LOCAL_SERVER_UUID']) {
    if (file[key] && shell[key] && file[key]!==shell[key]) throw Error(key+' 設定衝突，請先確認連線目標。');
  }
  const env = {...file,...shell};
  const uuid = env.MYSQL_LOCAL_SERVER_UUID || undefined;
  if (uuid && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(uuid)) throw Error('MYSQL_LOCAL_SERVER_UUID 格式有誤。');
  if (shell.MYSQL_USER && shell.MYSQL_USER!==file.MYSQL_USER) {
    env.MYSQL_PASSWORD = shell.MYSQL_PASSWORD;
    env.MYSQL_PASSWORD_FILE = shell.MYSQL_PASSWORD_FILE;
  }
  if (shell.MYSQL_PASSWORD && !shell.MYSQL_PASSWORD_FILE) delete env.MYSQL_PASSWORD_FILE;
  // Only pass the supported connection settings. Never accept arbitrary URLs or socket paths.
  const {user,password,ssl,serverPublicKey,allowPublicKeyRetrieval,charset} = createMysqlPoolOptions(env);
  const options = {host:'127.0.0.1',port:Number(env.MYSQL_PORT || 3306),database:'overdrive',user,password,
    ssl,serverPublicKey,allowPublicKeyRetrieval,charset,connectTimeout:8000,multipleStatements:false};
  return {options,uuid,askUser:!env.MYSQL_USER && !password};
}

async function ask(text,secret=false) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('需要互動式終端，請在本機 PowerShell 執行。');
  const hidden = new Writable({write(_chunk,_encoding,done){done();}});
  const rl = createInterface({input:process.stdin,output:secret ? hidden : process.stdout,terminal:true,historySize:0});
  const abort = new AbortController();
  rl.once('SIGINT',()=>abort.abort());
  try {
    if (secret) process.stdout.write(text);
    return await rl.question(secret ? '' : text,{signal:abort.signal});
  } finally {
    rl.close();
    if (secret) process.stdout.write('\n');
  }
}

export function safeError(err) {
  const hints = {
    ABORT_ERR:'已取消。',
    ECONNREFUSED:'無法連線，請核對本機 MySQL 服務與連接埠。',
    ER_ACCESS_DENIED_ERROR:'MySQL 登入失敗，請檢查本機帳密與權限。',
    ER_DBACCESS_DENIED_ERROR:'帳號沒有 overdrive 存取權限。',
    ER_BAD_DB_ERROR:'找不到 overdrive，請先確認連線。全新空庫請參考安裝指南。',
    ER_SIGNAL_EXCEPTION:'Migration 的來源或目標驗證未通過，請保持停寫並核對版本。',
    ER_TABLEACCESS_DENIED_ERROR:'維護帳號權限不足，請查閱升級指南。',
  };
  if (err.code || err.sqlMessage || err.sql) {
    return Object.hasOwn(hints,err.code) ? hints[err.code] : '操作失敗，請查閱升級指南。錯誤代碼 '+(/^[A-Z0-9_]+$/.test(err.code) ? err.code : 'MYSQL');
  }
  if (err.name!=='Error') return '設定或執行環境有誤，請核對升級指南。';
  return err.message;
}

export async function localCommand([operation,...rest], shell=process.env) {
  if (operation==='--help' || rest[0]==='--help') return console.log(help);
  if (rest.length || !['status','migrate'].includes(operation)) throw Error(help);
  const file = existsSync(envFile) ? parseEnv(readFileSync(envFile,'utf8')) : {};
  const {options,uuid,askUser} = localSettings(file,shell);
  console.log('僅供本人本機開發庫使用。請勿連線共用、正式或轉送的資料庫。');
  console.log('連線目標　127.0.0.1:'+options.port+'/overdrive');
  if (askUser) options.user = (await ask('本機 MySQL 帳號（預設 overdrive_app）　')).trim() || 'overdrive_app';
  if (!options.password) options.password = await ask('本機 MySQL 密碼（不顯示）　',true);
  if (!options.password) throw Error('未提供密碼，已停止。');
  const confirm = async (text,expected) => {
    const prompt = /^[0-9a-f]{6}$/i.test(expected) ? '輸入上方 UUID 最後 6 碼確認' : '輸入 '+expected+' 確認';
    return (await ask(text+' '+prompt+'，直接按 Enter 取消　')).trim().toLowerCase()===expected.toLowerCase();
  };
  const db = await mysql.createConnection(options);
  try {
    if (operation==='status') await db.query('SET SESSION TRANSACTION READ ONLY');
    const mode = await runLocal(db,options,{operation,uuid,confirm});
    if (mode==='blocked') process.exitCode = 1;
    if (mode==='cancelled') console.log('已取消，原庫未套用升級。');
    if (mode==='ready') console.log('唯讀檢查完畢。請核對個人開發庫身分並先停寫，詳見 docs/DATABASE_MIGRATION_GUIDE.md。');
  } finally { await db.end(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  localCommand(process.argv.slice(2)).catch(err=>{
    console.error(safeError(err));
    process.exitCode = 1;
  });
}
