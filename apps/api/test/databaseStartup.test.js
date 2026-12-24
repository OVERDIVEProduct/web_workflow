import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startupMessage, startupError, checkStartup } from '../../../scripts/database/startup-check.mjs';

test('startup errors give specific local instructions without echoing driver details', () => {
  for (const [code,pattern] of [
    ['ECONNREFUSED',/啟動 MySQL/], ['ETIMEDOUT',/連接埠/], ['ER_ACCESS_DENIED_ERROR',/登入失敗.*\.env/],
    ['ER_DBACCESS_DENIED_ERROR',/權限不足/], ['ER_TABLEACCESS_DENIED_ERROR',/權限不足/],
    ['ER_BAD_DB_ERROR',/全新空庫/], ['UNEXPECTED',/維護者/],
  ]) {
    const {ok,message}=startupError({code,message:'sensitive',sql:'sensitive',sqlMessage:'sensitive'});
    assert.equal(ok,false);
    assert.match(message,pattern);
    assert.doesNotMatch(message,/sensitive|db:(?:migrate|update)/);
  }
});

test('newer revisions, unknown checksums, unsafe instances and malformed objects never suggest upgrading', () => {
  const plan={mode:'blocked',tables:33,expected:'V4.2-S14 / 015',expectedTables:32,warnings:[],
    differences:[{kind:'column',table:'bad\nname',from:{name:'secret',default:'private'}}]};
  for(const recorded of ['V4.2-S15','V4.2-S14-016','V4.3-S01','V4.2-S14','unknown\nsecret']){
    const {ok,message}=startupMessage({...plan,recorded},'dev:local');
    assert.equal(ok,false);
    assert.match(message,/比程式新|維護者/);
    assert.doesNotMatch(message,/secret|private|db:(?:migrate|update)/);
  }
  const warning=startupMessage({...plan,mode:'outdated',warnings:['連接埠不符']},'dev:cloudflare');
  assert.equal(warning.ok,false);
  assert.doesNotMatch(warning.message,/db:(?:migrate|update)/);
  const mapped = {...plan,mode:'current',version:plan.expected,tables:32,warnings:['容器映射及轉送僅可檢查']};
  assert.equal(startupMessage(mapped,'dev:local').ok,true);
  assert.equal(startupMessage({...mapped,serverBlocked:true},'dev:local').ok,false);
});

test('invalid or conflicting setup fails before connecting',async()=>{
  for (const env of [{NODE_ENV:'production'},{MYSQL_DATABASE:'shared'},{MYSQL_HOST:'example.invalid'},
    {MYSQL_PORT:'100'},{MYSQL_SOCKET:'/tmp/mysql.sock'},{MYSQL_LOCAL_SERVER_UUID:'invalid'}, {MYSQL_PORT:'43301'}]) {
    const result=await checkStartup(env,'dev:local',{MYSQL_PORT:'43302'});
    assert.equal(result.ok,false);
    assert.match(result.message,/核對 \.env/);
    assert.doesNotMatch(result.message,/db:(?:migrate|update)/);
  }
});

test('both launchers stop on failed preflight before any app, tunnel or session replacement',()=>{
  for(const mode of ['local','cloudflare']){
    const file=readFileSync(new URL('../../../scripts/start-'+mode+'.ps1',import.meta.url),'utf8');
    const preflight=file.indexOf("startup-check.mjs') dev:"+mode);
    assert.ok(preflight>0 && preflight<file.indexOf('Start-Process powershell'));
    assert.match(file.slice(preflight),/dev:(?:local|cloudflare)\s+if \(\$LASTEXITCODE -ne 0\) \{ exit 1 \}/);
    if(mode==='cloudflare') {
      assert.ok(preflight<file.indexOf('\nStop-PreviousCloudflareSession'));
      assert.ok(preflight<file.indexOf('$tunnelProcess = Start-Process'));
      assert.match(file.slice(0,preflight),/if \(!\$StopOnly\) \{[^]*?& node \(Join-Path \$repoRoot 'scripts\\database\\/);
    }
    assert.doesNotMatch(file,/db:migrate|db:seed|db:init/);
  }
});
