import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export async function unusedCookiePort() {
  const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}

export const cookieGoogleSecret='isolated-cookie-google-secret';

export async function withCookieApi(options,{secure,origin,port},work) {
  port??=await unusedCookiePort();origin??=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['apps/api/src/server.js'],{
    cwd:fileURLToPath(new URL('../../../../',import.meta.url)),windowsHide:true,stdio:['ignore','pipe','pipe'],
    env:{...process.env,NODE_ENV:secure?'production':'development',GOOGLE_COOKIE_SECURE:String(secure),
      PORT:String(port),API_BIND_HOST:'127.0.0.1',MYSQL_HOST:options.host,MYSQL_PORT:String(options.port),
      MYSQL_DATABASE:options.database,MYSQL_USER:options.user,MYSQL_PASSWORD:options.password,MYSQL_PASSWORD_FILE:'',MYSQL_SSL:'false',MYSQL_SERVER_PUBLIC_KEY_FILE:'',
      API_CORS_ORIGIN:origin,OVERDRIVE_BOARD_ALLOWED_ORIGINS:origin,APP_PUBLIC_URL:origin,
      GOOGLE_OAUTH_FRONTEND_URL:origin,GOOGLE_OAUTH_REDIRECT_URI:origin+'/auth/google/callback',
      PASSWORD_RESET_FRONTEND_URL:origin+'/reset-password',GOOGLE_OAUTH_CLIENT_ID:'isolated-client',GOOGLE_OAUTH_CLIENT_SECRET:cookieGoogleSecret,
      PASSWORD_RESET_RATE_SECRET:'isolated-cookie-reset-secret-at-least-32-bytes',OVERDRIVE_CLOUDFLARE_INGRESS:'0',
      AUTH_TRUSTED_PROXIES:'',AUTH_TRUSTED_PROXY_HOSTS:'',ECPAY_ENABLED:'false',SMTP_HOST:'',OVERDRIVE_DIAGNOSTICS:'0',OVERDRIVE_ANONYMOUS_DEV:'0',
    }});
  let ready=false;child.stdout.on('data',data=>{if(data.toString().includes('API listening at'))ready=true;});child.stderr.on('data',()=>{});
  const exited=once(child,'exit');
  try {
    for(let i=0;!ready&&i<150;i++){if(child.exitCode!==null)break;await delay(100);}
    assert.equal(ready,true,'isolated Cookie API must start');
    await work({base:`http://127.0.0.1:${port}`,origin,port});
  } finally {
    if(child.exitCode===null)child.kill();await exited;
  }
}

export async function withPublicCookieTunnel(port,work) {
  const child=spawn(process.env.NGROK_PATH||'ngrok',['http',`http://127.0.0.1:${port}`,'--log','stdout','--log-format','json','--inspect=false'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let origin,buffer='',errorCode='connection unavailable',spawnError=false;
  child.on('error',()=>{spawnError=true;});
  const exited=new Promise(resolve=>{child.once('error',resolve);child.once('exit',resolve);});
  const observe=data=>{
    buffer+=data.toString();
    const lines=buffer.split(/\r?\n/);buffer=lines.pop()||'';
    for(const line of lines) {
      const code=line.match(/ERR_NGROK_\d+/);if(code)errorCode=code[0];
      try {const record=JSON.parse(line);if(record.msg==='started tunnel'&&typeof record.url==='string'&&record.url.startsWith('https://'))origin=new URL(record.url).origin;}catch{/* No raw agent output, tokens or cookies in results. */}
    }
  };
  child.stdout.on('data',observe);child.stderr.on('data',observe);
  try {
    for(let i=0;!origin&&!spawnError&&child.exitCode===null&&i<200;i++)await delay(100);
    if(!origin)throw new Error(`Public HTTPS tunnel unavailable (${spawnError?'ngrok unavailable':errorCode})`);
    await work(origin);
  } finally {if(!spawnError&&child.exitCode===null)child.kill();await exited;}
}
