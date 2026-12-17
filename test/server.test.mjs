import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { start } from '../server.mjs';

test('capture, sanitize before SQLite, replay to a separate port, persist and clear independently', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'relaydeck-'));
  const boot = () => start({ port: 0, capturePort: 0, echoPort: 0, directory });
  let app = await boot();
  t.after(() => {
    app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const dashboard = () => 'http://127.0.0.1:' + app.port;
  const capture = () => 'http://127.0.0.1:' + app.capturePort;
  async function call(path, data) {
    const res = await fetch(dashboard() + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'x-relaydeck': '1' },
      body: data ? JSON.stringify(data) : undefined,
    });
    const result = await res.json();
    assert.equal(res.status, 200, result.error);
    return result;
  }
  assert.equal((await fetch(dashboard() + '/api/state')).status, 403);
  assert.equal(
    (
      await fetch(dashboard() + '/api/clear', {
        method: 'POST',
        headers: { 'x-relaydeck': '1', origin: 'https://example.invalid' },
      })
    ).status,
    403,
  );
  assert.equal((await call('state')).requests[0].sample, true);
  await call('pause', { paused: true });
  assert.equal((await fetch(capture() + '/event')).status, 503);
  await call('pause', { paused: false });
  await call('keys', { keys: ['customer_code'] });
  const ack = await fetch(capture() + '/events?key1=ok&access_token=secret-ONE', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      authorization: 'Bearer secret-TWO',
      cookie: 'x=secret-THREE',
      'x-extra': 'hello',
    },
    body: JSON.stringify({ customer_code: 'secret-FOUR', ok: 123, password: 'secret-FIVE' }),
  });
  const { id } = await ack.json();
  const state = await call('state');
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].redactions, 5);
  const stored = await call('item/' + id);
  assert.equal(JSON.parse(stored.body).ok, 123);
  assert.doesNotMatch(JSON.stringify(stored), /secret-/);
  let received;
  const target = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    received = { method: req.method, url: req.url, body, headers: req.headers };
    res.writeHead(201, { 'Content-Type': 'application/json', 'Set-Cookie': 'example=secret-SIX' });
    res.end(JSON.stringify({ success: true, api_key: 'secret-SEVEN' }));
  });
  target.listen(0, '127.0.0.1');
  await once(target, 'listening');
  t.after(() => target.close());
  const saved = await call('targets', {
    name: 'Stage',
    url: 'http://127.0.0.1:' + target.address().port + '/v1',
  });
  const result = await call('replay', { id, target: saved.selected });
  assert.equal(result.status, 201);
  assert.equal(received.method, 'POST');
  assert.equal(received.url, '/v1/events?key1=ok&access_token=%5BREDACTED%5D');
  assert.equal(received.headers['x-extra'], 'hello');
  assert.equal(received.headers.authorization, undefined);
  assert.equal(received.headers.cookie, undefined);
  assert.equal(JSON.parse(received.body).password, '[REDACTED]');
  assert.doesNotMatch(JSON.stringify([received, result]), /secret-/);
  app.close();
  assert.equal(readFileSync(join(directory, 'relay.sqlite')).includes('secret-'), false);
  app = await boot();
  assert.equal((await call('state')).history[0].id, result.id);
  assert.equal((await call('item/' + id)).id, id);
  const cleared = await call('clear', { kind: 'requests' });
  assert.equal(cleared.requests.length, 0);
  assert.equal(cleared.history.length, 1);
  assert.equal((await call('clear', { kind: 'history' })).history.length, 0);
  const rejected = await fetch(capture() + '/big', {
    method: 'POST',
    body: 'x'.repeat(1024 * 1024 + 1),
  });
  assert.equal(rejected.status, 413);
});
