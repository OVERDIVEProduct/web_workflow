// Loaded only by the isolated execution-server test process. No outbound HTTPS.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';

https.request = (url, options, respond) => {
  assert.equal(url.origin, 'https://discord.com');
  const request = new EventEmitter();
  request.end = body => {
    const sending = options.method === 'POST';
    if (sending) {
      assert.equal(url.search, '?wait=true');
      const payload = JSON.parse(body);
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      assert.equal(payload.content, 'Test message');
    } else assert.equal(options.method, 'GET');
    const json = sending ? { id: 'mock-message' } :
      { id: url.pathname.split('/').at(-2), name: 'Mock channel', type: 1, channel_id: '1' };
    const response = Readable.from([Buffer.from(JSON.stringify(json))]);
    respond(Object.assign(response, { headers: {}, statusCode: 200 }));
  };
  return request;
};
