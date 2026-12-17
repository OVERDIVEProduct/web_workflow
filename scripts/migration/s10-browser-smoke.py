"""Synthetic real Chromium backup smoke test, independent of the app build.
Requires Python Playwright and installed Chromium; no real browser profile/data.
"""
import functools, hashlib, http.server, json, os, pathlib, shutil, tempfile, threading
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)))
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
account='00000000-0000-4000-8000-000000000002'; other='00000000-0000-4000-8000-000000000003'; board='00000000-0000-4000-8000-000000000001'
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('S10_CHROMIUM') or shutil.which('chromium'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        context=browser.new_context(accept_downloads=True)
        page=context.new_page();page.goto(f'http://127.0.0.1:{server.server_port}/');page.add_script_tag(path=str(ROOT/'s10-browser-backup.js'))
        opts={'accountId':account,'includeUnscoped':True,'includeLegacyDocuments':True,'confirmPrivateBackup':True}
        missing=page.evaluate('(o)=>OVERDRIVE_S10_BACKUP.capture(o)',opts)
        assert json.loads(missing['payloadJson'])['indexedDB']['present'] is False
        assert page.evaluate('async()=> (await indexedDB.databases()).length')==0
        page.evaluate('''async ({account,other,board})=>{
          const doc={id:board,nodes:[{id:'n',type:'manualTrigger',position:{x:1,y:2},data:{label:'開始',pinnedData:[{json:{保留:42}}]}}],edges:[],groups:[]};
          localStorage.setItem('overdrive:boards:account:'+account,JSON.stringify([{id:board,name:'測試',storage:'local'}]));
          localStorage.setItem('overdrive:boards:account:'+other,'OTHER-ACCOUNT');
          localStorage.setItem('overdrive:workflow:'+board,JSON.stringify(doc));
          localStorage.setItem('overdrive:server-boards','["legacy"]');
          localStorage.setItem('overdrive:registered-account-id','EXCLUDED-ACCOUNT');
          localStorage.setItem('overdrive:favorite:'+board,'1');
          sessionStorage.setItem('overdrive:registered-account-details','EXCLUDED-SESSION');
          await new Promise((resolve,reject)=>{const r=indexedDB.open('overdrive-local-boards',1);r.onupgradeneeded=()=>r.result.createObjectStore('documents',{keyPath:'id'});r.onerror=reject;r.onsuccess=()=>{const d=r.result,t=d.transaction('documents','readwrite');t.objectStore('documents').put(doc);t.oncomplete=()=>{d.close();resolve();};t.onerror=reject;};});
        }''',{'account':account,'other':other,'board':board})
        before=page.evaluate('()=>JSON.stringify({...localStorage})')
        envelope=page.evaluate('(o)=>OVERDRIVE_S10_BACKUP.capture(o)',opts);payload=json.loads(envelope['payloadJson']);assert hashlib.sha256(envelope['payloadJson'].encode()).hexdigest()==envelope['sha256']
        assert len(payload['indexedDB']['records'])==1
        assert payload['indexedDB']['records'][0]['value']['nodes'][0]['data']['pinnedData'][0]['json']['保留']==42
        assert 'OTHER-ACCOUNT' not in envelope['payloadJson'] and 'EXCLUDED-ACCOUNT' not in envelope['payloadJson'] and 'EXCLUDED-SESSION' not in envelope['payloadJson'] and 'overdrive:favorite:' not in envelope['payloadJson']
        assert page.evaluate('()=>JSON.stringify({...localStorage})')==before
        with page.expect_download() as download:
            page.evaluate('(o)=>OVERDRIVE_S10_BACKUP.download(o)',opts)
        with tempfile.TemporaryDirectory() as d:
            output=pathlib.Path(d)/'backup.json';download.value.save_as(output);raw=json.loads(output.read_text());assert hashlib.sha256(raw['payloadJson'].encode()).hexdigest()==raw['sha256'];assert json.loads(raw['payloadJson'])['localStorage']==payload['localStorage']
        # Unsupported structured clone value cannot be silently lost.
        page.evaluate('''async()=>{await new Promise((resolve,reject)=>{const r=indexedDB.open('overdrive-local-boards',1);r.onsuccess=()=>{const d=r.result,t=d.transaction('documents','readwrite');t.objectStore('documents').put({id:'synthetic-binary',bytes:new Uint8Array([1,2])});t.oncomplete=()=>{d.close();resolve();};t.onerror=reject;};r.onerror=reject;});}''')
        rejected=page.evaluate('async o=>{try{await OVERDRIVE_S10_BACKUP.capture(o);return false}catch{return true}}',opts);assert rejected
        assert page.evaluate('()=>JSON.stringify({...localStorage})')==before
        print('PASS: real Chromium, missing DB not created; exact JSON/Pin Data, account scope and exclusion; actual download SHA-256; unsupported IDB binary refused; LocalStorage unchanged. Synthetic isolated context only.')
        context.close();browser.close()
finally:
    server.shutdown();server.server_close();thread.join(timeout=5)
