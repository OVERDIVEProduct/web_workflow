import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetadataSubscription } from '../src/features/workflow/api/metadataEvents.ts';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function fixture() {
  const sockets = [], states = [], diagnostics = [];
  let invalidations = 0, denied = 0;
  const dispose = createMetadataSubscription({ url: 'ws://local/collab/metadata?secret=never-log', accountId: 'private-account', isCurrent: () => true,
    onInvalidation: () => invalidations++, onReady: value => states.push(value), onDenied: () => denied++, onDiagnostic: value => diagnostics.push(value), retryMs: 5,
    makeSocket: () => {
      const ws = { readyState: 0, closeCalls: 0,
        close(code = 1000) { this.closeCalls++; this.readyState = 3; this.onclose?.({ code }); },
        open() { this.readyState = 1; this.onopen?.(); },
        emit(message) { this.onmessage?.({ data: JSON.stringify(message) }); },
        ready() { this.open(); this.emit({ type: 'metadata.ready', accountId: 'private-account' }); },
      };
      sockets.push(ws); return ws;
    } });
  return { sockets, states, diagnostics, dispose, get invalidations() { return invalidations; }, get denied() { return denied; } };
}
test('StrictMode immediate cleanup creates no CONNECTING socket', async () => {
  const f = fixture(); f.dispose(); await pause(10); assert.equal(f.sockets.length, 0);
});
test('pending cleanup waits for open then closes without delivering events', async () => {
  const f = fixture(); await pause(5); const ws = f.sockets[0];
  f.dispose(); assert.equal(ws.closeCalls, 0);
  ws.emit({ type: 'metadata.ready', accountId: 'private-account' }); assert.equal(f.invalidations, 0);
  ws.open(); assert.equal(ws.closeCalls, 1); await pause(20); assert.equal(f.sockets.length, 1);
});
test('abandoned handshake has a bounded cleanup deadline', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(); context.mock.timers.tick(1); const ws = f.sockets[0];
  f.dispose(); context.mock.timers.tick(9999); assert.equal(ws.closeCalls, 0);
  context.mock.timers.tick(1); assert.equal(ws.closeCalls, 1);
  context.mock.timers.tick(60000); assert.equal(f.sockets.length, 1);
});
test('errors await native close; recoverable close retries without exposing secrets', async () => {
  const f = fixture();
  try {
    await pause(5); const ws = f.sockets[0]; ws.onerror(); assert.equal(ws.closeCalls, 0);
    ws.close(1006); await pause(25); assert.equal(f.sockets.length, 2); f.sockets[1].ready();
    assert.equal(f.invalidations, 1);
    assert.doesNotMatch(JSON.stringify(f.diagnostics), /private-account|secret|ws:\/\//);
  } finally { f.dispose(); }
});
test('expired or forbidden sessions stop retrying and request auth refresh', async () => {
  for (const code of [4401, 4403]) {
    const f = fixture();
    try { await pause(5); f.sockets[0].ready(); f.sockets[0].close(code); await pause(25);
      assert.equal(f.sockets.length, 1); assert.equal(f.denied, 1); assert.deepEqual(f.states, [true, false]);
    } finally { f.dispose(); }
  }
});
