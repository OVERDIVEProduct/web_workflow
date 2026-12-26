import test from 'node:test';
import assert from 'node:assert/strict';
import { watchRunEvents } from '../src/features/workflow/api/runEventWatch.ts';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
class FakeSocket {
  close(){this.closed=true;}
  send(value){this.subscription=JSON.parse(value);}
  emit(type){this.onmessage({data:JSON.stringify({type})});}
}
test('ready stops periodic REST; invalidation fetches; disconnected falls back; denial stops and clears',async()=>{
  const sockets=[];let requests=0,denied=0;
  const stop=watchRunEvents({base:'/api',boardId:'A',pageUrl:'https://example.test/',makeSocket:url=>{assert.equal(url,'wss://example.test/api/boards/A/run-events');const s=new FakeSocket();sockets.push(s);return s;},poll:async()=>{requests++;return 20;},onDenied:()=>denied++});
  try {
    const a=sockets[0];a.onopen();assert.deepEqual(a.subscription,{type:'subscribe'});
    a.emit('run.ready');await sleep(70); const healthy=requests;
    a.emit('run.heartbeat');
    await sleep(80);assert.equal(requests,healthy);
    a.emit('run.invalidate');await sleep(10);assert.equal(requests,healthy+1);
    a.onclose({code:1006});await sleep(90);assert(requests>healthy+2);
    await sleep(750);const b=sockets[1];assert(b);b.emit('run.ready');await sleep(30);
    const recovered=requests;await sleep(70);assert.equal(requests,recovered);
    b.onclose({code:4403});await sleep(40);assert.equal(denied,1);assert.equal(requests,recovered);
  } finally {stop();}
});
test('board summaries still load when the subscription stalls', async () => {
  let calls = 0;
  const stop = watchRunEvents({
    base: '/api', boardId: 'A', pageUrl: 'https://example.test/',
    makeSocket: () => new FakeSocket(),
    poll: async () => { calls++; return 1200; },
    onDenied: () => assert.fail(),
  });
  try {
    assert.equal(calls, 1);
  } finally { stop(); }
});
test('a denied run subscription cannot poll or invalidate a replacement subscription', async () => {
  for (const code of [4401, 4403, 4404]) {
    const first = new FakeSocket(), second = new FakeSocket();
    const pending = Promise.withResolvers();
    let staleCalls = 0, currentCalls = 0, denials = 0;
    const shared = { base: '/api', boardId: 'A', pageUrl: 'https://example.test/', onDenied: () => denials++ };
    const stopFirst = watchRunEvents({
      ...shared, makeSocket: () => first,
      poll: () => { staleCalls++; return pending.promise; },
    });
    let stopSecond;
    try {
      first.emit('run.ready');
      first.onclose({ code });
      assert.equal(denials, 1);
      assert.ok(first.closed);

      // Only the owner of the watcher can start a new subscription after revalidation.
      stopSecond = watchRunEvents({
        ...shared, makeSocket: () => second,
        poll: async () => { currentCalls++; return 1200; },
      });
      second.emit('run.ready');
      first.onclose({ code });
      first.emit('run.invalidate');
      pending.resolve(1);
      await sleep(10);
      assert.equal(staleCalls, 1);
      assert.equal(denials, 1);
      const before = currentCalls;
      second.emit('run.invalidate');
      assert.equal(currentCalls, before + 1);
    } finally { stopFirst(); stopSecond?.(); }
  }
});
test('inflight changes are coalesced and terminal result stops the socket',async()=>{
  let calls=0, release;const socket=new FakeSocket();
  const stop=watchRunEvents({base:'/api',runId:'id',sessionKey:'secret',pageUrl:'http://localhost/',makeSocket:()=>socket,poll:async()=>{calls++;if(calls===1){await new Promise(r=>release=r);return 20;}return null;},onDenied:()=>assert.fail()});
  try {socket.onopen();socket.emit('run.ready');for(let i=0;i<50;i++)socket.emit('run.invalidate');assert.equal(calls,1);release();await sleep(30);assert.equal(calls,2);assert(socket.closed);}
  finally{stop();}
});
