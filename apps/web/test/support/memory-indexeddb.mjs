// Minimal deterministic test double for the storage adapter. Real IndexedDB is
// exercised separately using headless Chromium, not claimed by these tests.
export function installMemoryIndexedDB() {
  const records = new Map();
  const database = {createObjectStore(){},close(){},transaction(){
    const tx = {error:null,objectStore(){return Object.fromEntries(['get','put','add','delete'].map(method=>[method,value=>{
      const request={result:undefined,error:null};
      queueMicrotask(()=>{try {
        if(method==='get')request.result=structuredClone(records.get(value));
        else if(method==='delete')records.delete(value);
        else {if(method==='add'&&records.has(value.id))throw Error('ConstraintError'); records.set(value.id,structuredClone(value));request.result=value.id;}
        tx.oncomplete?.();
      }catch(error){tx.error=error;request.error=error;tx.onabort?.();}});
      return request;
    }]));}};
    return tx;
  }};
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{open(){const request={result:database};queueMicrotask(()=>request.onsuccess?.());return request;}}});
  return records;
}
