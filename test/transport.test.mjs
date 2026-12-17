import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { replay, validateTarget } from '../transport.mjs';

test('target restrictions', () => {
  assert.equal(validateTarget('http://localhost:123/a/'), 'http://localhost:123/a');
  assert.equal(validateTarget('http://[::1]:123/'), 'http://[::1]:123');
  for (const url of [
    'http://example.com',
    'http://127.example.com',
    'https://example.test/#',
    'file:///etc/passwd',
    'https://a:b@example.com',
    'https://example.com/?x=1',
  ])
    assert.throws(() => validateTarget(url));
});

test('replay preserves prefix and strips sensitive headers', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(302, { location: '/elsewhere' });
    res.end(JSON.stringify({ url: req.url, headers: req.headers }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const target = `http://127.0.0.1:${server.address().port}/prefix`;
  const response = await replay(
    {
      method: 'GET',
      path: '/hello?q=1',
      headers: {
        authorization: 'secret',
        cookie: 'x',
        'x-test': '[REDACTED]',
        connection: 'x-remove',
        'x-remove': 'secret',
        'x-safe': 'yes',
      },
    },
    target,
  );
  assert.equal(response.status, 302);
  const received = JSON.parse(response.body);
  assert.equal(received.url, '/prefix/hello?q=1');
  assert.equal(received.headers['x-safe'], 'yes');
  for (const key of ['authorization', 'cookie', 'x-test', 'x-remove'])
    assert.equal(received.headers[key], undefined);
  for (const path of ['//evil', '/../evil', '/%2e%2e/evil', '/%2fevil'])
    await assert.rejects(replay({ method: 'GET', path }, target));
  await assert.rejects(replay({ method: 'POST', path: '/', omitted: true }, target));
});
