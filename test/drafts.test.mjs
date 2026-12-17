import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { start } from '../server.mjs';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'relay-draft-'));
  const app = await start({ port: 0, capturePort: 0, echoPort: 0, directory });
  const received = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    received.push({ method: req.method, url: req.url, headers: req.headers, body });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ path: req.url, headers: req.headers, body: JSON.parse(body) }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    app.close();
    server.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.port}`;
  async function call(path, data) {
    const res = await fetch(`${base}/api/${path}`, {
      method: data ? 'POST' : 'GET',
      headers: { 'x-relaydeck': '1' },
      body: data ? JSON.stringify(data) : undefined,
    });
    return { status: res.status, data: await res.json() };
  }
  await call('keys', { keys: ['customer_code'] });
  const ack = await fetch(`http://127.0.0.1:${app.capturePort}/events?original=one`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-original': 'yes' },
    body: '{"original":true}',
  });
  const { id } = await ack.json();
  const target = (
    await call('targets', { name: 'Local', url: `http://127.0.0.1:${server.address().port}/v1` })
  ).data.selected;
  return { directory, call, id, target, received };
}

test('draft replaces request fields for one replay and sanitizes history and echoed response', async (t) => {
  const { directory, call, id, target, received } = await fixture(t);
  const original = (await call(`item/${id}`)).data;
  const draft = {
    headers: [
      ['content-type', 'application/json'],
      ['authorization', 'Bearer draft-secret-auth'],
      ['x-custom', 'edited'],
    ],
    query: [
      ['tag', 'one'],
      ['tag', 'two'],
      ['token', 'draft-secret-query'],
      ['customer_code', 'draft-secret-custom'],
    ],
    body: JSON.stringify({
      password: 'draft-secret-body',
      customer_code: 'draft-secret-code',
      ok: true,
    }),
  };
  const result = await call('replay', { id, target, draft });
  assert.equal(result.status, 200, result.data.error);
  assert.equal(received[0].method, 'POST');
  assert.equal(
    received[0].url,
    '/v1/events?tag=one&tag=two&token=draft-secret-query&customer_code=draft-secret-custom',
  );
  assert.equal(received[0].headers.authorization, 'Bearer draft-secret-auth');
  assert.equal(received[0].headers['x-original'], undefined);
  assert.equal(JSON.parse(received[0].body).password, 'draft-secret-body');
  assert.deepEqual((await call(`item/${id}`)).data, original);
  const history = (await call('state')).data.history;
  assert.ok(history.length);
  assert.doesNotMatch(JSON.stringify([result.data, history]), /draft-secret-/);
  const replay = await call('replay', { id, target });
  assert.equal(replay.status, 200, replay.data.error);
  assert.equal(received[1].url, '/v1/events?original=one');
  assert.equal(received[1].headers['x-original'], 'yes');
  assert.equal(received[1].headers.authorization, undefined);
  assert.deepEqual(JSON.parse(received[1].body), { original: true });
  const detail = (await call('item/' + result.data.id)).data;
  assert.equal(detail.sourceId, id);
  assert.equal(detail.edited, true);
  assert.equal(detail.headers['x-custom'], 'edited');
  assert.equal(detail.headers.authorization, '[REDACTED]');
  assert.equal(new URLSearchParams(detail.path.split('?')[1]).get('customer_code'), '[REDACTED]');
  assert.equal(JSON.parse(detail.body).password, '[REDACTED]');
  assert.doesNotMatch(JSON.stringify(detail), /draft-secret-/);
  assert.equal(readFileSync(join(directory, 'relay.sqlite')).includes('draft-secret-'), false);
});

test('rejects malformed and unsafe drafts without sending', async (t) => {
  const { call, id, target, received } = await fixture(t);
  const valid = { headers: [['content-type', 'application/json']], query: [], body: '{}' };
  for (const draft of [
    { ...valid, body: '{broken' },
    { ...valid, headers: [['bad header', 'x']] },
    {
      ...valid,
      headers: [
        ['X-Trace', 'x'],
        ['x-trace', 'y'],
      ],
    },
    { ...valid, headers: [['Connection', 'upgrade']] },
    { ...valid, headers: [['Content-Type', 'application/octet-stream']] },
    { ...valid, headers: [['x-test', 'bad\r\nvalue']] },
    { ...valid, headers: [['Host', 'example.test']] },
    { ...valid, headers: [['Content-Length', '1']] },
    { ...valid, headers: [['x-only']] },
    { ...valid, query: [['x', 1]] },
    { ...valid, query: {} },
    { ...valid, body: 'x'.repeat(1024 * 1024 + 1) },
  ]) {
    const response = await call('replay', { id, target, draft });
    assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(response));
  }
  assert.equal(received.length, 0);
});

test('form drafts keep repeated keys and encode query values without mutating their source', async (t) => {
  const { call, id } = await fixture(t);
  const original = (await call('item/' + id)).data;
  const result = await call('replay', {
    id,
    target: 'echo',
    draft: {
      query: [
        ['category', 'one & two'],
        ['category', '+'],
        ['token', 'test phrase'],
      ],
      headers: [['Content-Type', 'application/x-www-form-urlencoded']],
      body: 'color=green&color=red&password=demo-only',
    },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.status, 200);
  assert.equal(result.data.path, '/events?category=one+%26+two&category=%2B&token=%5BREDACTED%5D');
  assert.equal(result.data.body, 'color=green&color=red&password=%5BREDACTED%5D');
  assert.doesNotMatch(JSON.stringify(result.data), /demo-only|test[ +]phrase/);
  assert.deepEqual((await call('item/' + id)).data, original);
});
