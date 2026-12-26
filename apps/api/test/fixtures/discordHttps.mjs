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
      const id = url.pathname.split('/').at(-2);
      if (id === '6'.repeat(18) || id === '7'.repeat(18)) {
        const mode = id[0] === '6' ? 'here' : 'everyone';
        assert.deepEqual(payload.allowed_mentions, { parse: ['everyone'] });
        assert.equal(payload.content, '@' + mode + '\nTest message ＠everyone ＠here');
      } else if (id === '3'.repeat(18)) {
        const users = ['4'.repeat(18), '5'.repeat(18)];
        assert.deepEqual(payload.allowed_mentions, { parse: [], users });
        assert.equal(payload.content, users.map(id => '<@' + id + '>').join(' ') + '\nTest message');
      } else {
        assert.deepEqual(payload.allowed_mentions, { parse: [] });
        assert.equal(payload.content, 'Test message');
      }
    } else assert.equal(options.method, 'GET');
    const json = sending ? { id: 'mock-message' } :
      { id: url.pathname.split('/').at(-2), name: 'Mock channel', type: 1, channel_id: '1' };
    const response = Readable.from([Buffer.from(JSON.stringify(json))]);
    respond(Object.assign(response, { headers: {}, statusCode: 200 }));
  };
  return request;
};
