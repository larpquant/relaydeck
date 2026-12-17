import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitize } from '../redact.mjs';

test('redacts recursive JSON, headers, query and custom keys', () => {
  const result = sanitize(
    {
      path: '/x?token=abc&ok=yes',
      headers: { Authorization: 'abc', 'content-type': 'application/json' },
      body: JSON.stringify({ nested: [{ password: 'abc', keep: 'yes', internal: 'secret' }] }),
    },
    ['internal'],
  );
  assert.equal(result.path, '/x?token=%5BREDACTED%5D&ok=yes');
  assert.equal(result.headers.Authorization, '[REDACTED]');
  assert.deepEqual(JSON.parse(result.body), {
    nested: [{ password: '[REDACTED]', keep: 'yes', internal: '[REDACTED]' }],
  });
  assert.equal(result.redactions, 4);
});
test('handles form duplicates and rejects unknown body formats', () => {
  const result = sanitize({
    path: '/',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'token=a&token=b&ok=c',
  });
  assert.equal(result.body, 'token=%5BREDACTED%5D&token=%5BREDACTED%5D&ok=c');
  assert.equal(result.redactions, 2);
  assert.equal(
    sanitize({ body: 'secret', headers: { 'content-type': 'application/octet-stream' } }).omitted,
    true,
  );
  assert.equal(
    sanitize({ body: '{broken', headers: { 'content-type': 'application/json' } }).omitted,
    true,
  );
});

test('encoded path credentials, embedded links, JWTs and non-identity encodings', () => {
  const result = sanitize({
    path: '/webhooks/%73k_test_unwanted123?key=unwanted&v=1',
    headers: { referer: 'https://example.test/go?token=unwanted', 'content-type': 'application/json' },
    body: '{"id":900719925474099312345,"value":"eyJunwanted.abc.def","auth":"unwanted"}',
  });
  assert.doesNotMatch(JSON.stringify(result), /unwanted/);
  assert.match(result.body, /900719925474099312345/);
  assert.equal(result.redactions, 5);
  const encoded = sanitize({
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-encoding': 'gzip' },
    body: 'unwanted',
  });
  assert.equal(encoded.omitted, true);
  assert.doesNotMatch(encoded.body, /unwanted/);
});

test('JSON sent by clients with default or missing content type is sanitized', () => {
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', '']) {
    const raw = '{"password":"hidden","user":"demo"}';
    const clean = sanitize({ headers: { 'content-type': type }, body: raw });
    assert.equal(JSON.parse(clean.body).password, '[REDACTED]');
    assert.equal(clean.omitted, false);
  }
});
