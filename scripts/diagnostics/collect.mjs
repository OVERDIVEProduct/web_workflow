import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { maintain,status,clear,limits,collect,query } from '../../apps/api/src/diagnostics/storage.js';
try{process.loadEnvFile(fileURLToPath(new URL('../../.env',import.meta.url)));}catch(error){if(error.code!=='ENOENT')throw error;}
const dir=process.env.OVERDRIVE_LOG_DIR?resolve(process.env.OVERDRIVE_LOG_DIR):fileURLToPath(new URL('../../logs/',import.meta.url));
const action=process.argv[2]??'collect';
fs.mkdirSync(dir,{recursive:true});
const flag=resolve(dir,'.enabled');
if(action==='enable'){fs.writeFileSync(flag,'1',{mode:0o600});console.log('Enabled for next backend start. Set VITE_COLLAB_DIAGNOSTICS=1 before starting web.');}
else if(action==='disable'){fs.rmSync(flag,{force:true});console.log('Disabled for next backend start (unless environment overrides).');}
else if(action==='status')console.log(JSON.stringify({enabledOnRestart:process.env.OVERDRIVE_DIAGNOSTICS==='1'||(process.env.OVERDRIVE_DIAGNOSTICS!=='0'&&fs.existsSync(flag)),limits:limits(),files:status(dir)},null,2));
else if(action==='clear'){if(!process.argv.includes('--confirm'))throw Error('Stop all services first, then run npm run logs:clear -- --confirm');await clear(dir);}
else if(action==='collect'){
 const exportDir=fileURLToPath(new URL('../../.tmp/diagnostics/',import.meta.url));
 fs.mkdirSync(exportDir,{recursive:true});
 const path=resolve(exportDir,'collaboration.log');
 console.log({path,...await collect(dir,path)});
}else if(action==='query'){
 const args=process.argv.slice(3);
 const filters={};
 const allowed=new Set(['event','boardId','runId','level','limit']);
 for(let i=0;i<args.length;i+=2){
  const key=args[i].slice(2),value=args[i+1];
  if(!args[i].startsWith('--')||!allowed.has(key)||!value)throw Error('Use --event, --boardId, --runId, --level, --limit');
  filters[key]=key==='limit'?Number(value):value;
 }
 for(const row of await query(dir,filters))console.log(JSON.stringify(row));
}
else if(action==='maintain')console.log(await maintain(dir));
else throw Error('Unknown diagnostics action');
