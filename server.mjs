import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { replay, validateTarget } from './transport.mjs';
import { sanitize } from './redact.mjs';
import { prepareDraft } from './draft.mjs';
import { examples } from './samples.mjs';

const host = '127.0.0.1';
const files = {
  '/': 'index.html',
  '/app.js': 'app.js',
  '/editor.js': 'editor.js',
  '/request-fields.js': 'request-fields.js',
  '/style.css': 'style.css',
  '/icons.svg': 'icons.svg',
  '/mark.svg': 'mark.svg',
  '/mono.woff2': 'mono.woff2',
  '/inter.woff2': 'inter.woff2',
};
const types = {
  js: 'text/javascript',
  html: 'text/html',
  css: 'text/css',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
};
const jsonHeader = { 'content-type': 'application/json; charset=utf-8' };
function json(res, status, value) {
  res.writeHead(status, jsonHeader);
  res.end(JSON.stringify(value));
}
function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
async function read(req, limit = 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail('Payload too large', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function serve(fn) {
  return http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    try {
      await fn(req, res);
    } catch (err) {
      if (res.headersSent) res.destroy();
      else json(res, err.status || 500, { error: err.status ? err.message : 'Unexpected server error' });
    }
  });
}
async function listen(server, port) {
  server.listen(port, host);
  await once(server, 'listening');
  return server.address().port;
}
export async function start({
  port = 8787,
  capturePort = 8788,
  echoPort = 8789,
  directory = process.env.RELAY_DATA || fileURLToPath(new URL('./.data/', import.meta.url)),
} = {}) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(resolve(directory, 'relay.sqlite'));
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS traffic (id TEXT PRIMARY KEY, kind TEXT NOT NULL, summary TEXT NOT NULL, detail TEXT NOT NULL);`);
  const save = (key, value) =>
    db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(key, JSON.stringify(value));
  const get = (key, fallback) =>
    JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? 'null') ??
    fallback;
  const streams = new Set();
  function broadcast() {
    for (const res of streams) res.write('data: refresh\n\n');
  }
  const summary = ({
    id,
    time,
    method,
    path,
    status,
    duration,
    size,
    redactions,
    sample,
    target,
    error,
    omitted,
    edited,
  }) => ({
    edited,
    id,
    time,
    method,
    path,
    status,
    duration,
    size,
    redactions,
    sample,
    target,
    error,
    omitted,
  });
  function store(kind, item) {
    db.prepare('INSERT INTO traffic VALUES(?,?,?,?)').run(
      item.id,
      kind,
      JSON.stringify(summary(item)),
      JSON.stringify(item),
    );
    db.prepare(
      'DELETE FROM traffic WHERE rowid IN (SELECT rowid FROM traffic WHERE kind=? ORDER BY rowid DESC LIMIT -1 OFFSET ?)',
    ).run(kind, kind === 'requests' ? 250 : 100);
    broadcast();
  }
  const list = (kind) =>
    db
      .prepare('SELECT summary FROM traffic WHERE kind=? ORDER BY rowid DESC')
      .all(kind)
      .map((row) => JSON.parse(row.summary));
  const find = (id) =>
    samples.find((x) => x.id === id) ??
    JSON.parse(db.prepare('SELECT detail FROM traffic WHERE id=?').get(id)?.detail ?? 'null');
  let paused = get('paused', false),
    keys = get('keys', []);
  const echo = serve(async (req, res) => {
    const body = await read(req, 4 * 1024 * 1024);
    json(res, 200, { received: true, method: req.method, path: req.url, bytes: body.length });
  });
  const capture = serve(async (req, res) => {
    if (paused) return json(res, 503, { error: 'Capture paused' });
    if (!req.url.startsWith('/')) fail('Expected a relative request path');
    const startTime = performance.now();
    const payload = await read(req);
    if (paused) return json(res, 503, { error: 'Capture paused' });
    const clean = sanitize(
      { path: req.url, headers: req.headers, body: payload.toString('utf8') },
      keys,
    );
    const id = randomUUID(),
      status = 200,
      duration = Math.round(performance.now() - startTime);
    const ack = { received: true, id };
    const response = {
      status,
      duration,
      headers: jsonHeader,
      body: req.method === 'HEAD' ? '' : JSON.stringify(ack),
    };
    if (showSamples) {
      showSamples = false;
      save('examples', false);
    }
    store('requests', {
      id,
      method: req.method,
      time: Date.now(),
      size: payload.length,
      status,
      duration,
      ...clean,
      response,
    });
    json(res, status, ack);
  });
  let samples = [],
    showSamples = get('examples', true),
    targets = [],
    selected;
  function state() {
    return {
      paused,
      keys,
      targets,
      selected,
      showSamples,
      endpoint: 'http://localhost:' + capturePort,
      requests: [...list('requests'), ...(showSamples ? samples.map(summary) : [])],
      history: list('history'),
    };
  }
  const dashboard = serve(async (req, res) => {
    res.setHeader(
      'content-security-policy',
      "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader('referrer-policy', 'no-referrer');
    const allowed = ['localhost:' + port, host + ':' + port];
    if (
      !allowed.includes(req.headers.host) ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
    )
      fail('Invalid origin', 403);
    const path = req.url;
    if (req.method === 'GET' && Object.hasOwn(files, path)) {
      const file = files[path];
      res.setHeader('content-type', types[file.split('.').pop()]);
      return res.end(readFileSync(new URL('./public/' + file, import.meta.url)));
    }
    if (req.method === 'GET' && path === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      streams.add(res);
      res.write('data: connected\n\n');
      res.on('close', () => streams.delete(res));
      return;
    }
    if (req.headers['x-relaydeck'] !== '1') fail('Missing dashboard header', 403);
    if (req.method === 'GET' && path === '/api/state') return json(res, 200, state());
    if (req.method === 'GET' && path.startsWith('/api/item/')) {
      const item = find(path.slice(10));
      if (!item) fail('Request no longer available', 404);
      return json(res, 200, item);
    }
    if (req.method !== 'POST') fail('Not found', 404);
    let data;
    try {
      data = JSON.parse(await read(req, path === '/api/replay' ? 7 * 1024 * 1024 : 16384));
    } catch (e) {
      if (e.status) throw e;
      fail('Invalid input');
    }
    if (!data || typeof data !== 'object') fail('Invalid input');
    switch (path) {
      case '/api/pause':
        paused = !!data.paused;
        save('paused', paused);
        break;
      case '/api/examples':
        showSamples = !!data.show;
        save('examples', showSamples);
        break;
      case '/api/keys':
        if (
          !Array.isArray(data.keys) ||
          data.keys.length > 50 ||
          !data.keys.every((k) => typeof k === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(k))
        )
          fail('Use up to 50 field names with letters, digits, dots, dashes or underscores.');
        keys = [...new Set(data.keys)];
        save('keys', keys);
        break;
      case '/api/targets': {
        if (targets.length >= 30) fail('Remove an unused target first.');
        if (
          typeof data.name !== 'string' ||
          !data.name.trim() ||
          data.name.length > 40 ||
          typeof data.url !== 'string' ||
          data.url.length > 500
        )
          fail('Enter a target name and URL.');
        let url;
        try {
          url = validateTarget(data.url.trim());
        } catch (e) {
          fail(e.message);
        }
        if (targets.some((t) => t.url === url)) fail('That target already exists.');
        const dest = new URL(url);
        if (
          [host, 'localhost'].includes(dest.hostname) &&
          [port, capturePort].includes(Number(dest.port))
        )
          fail('Choose a port other than the debugger or capture port.');
        selected = randomUUID();
        targets.push({ id: selected, name: data.name.trim(), url });
        save('targets', targets.slice(1));
        save('selected', selected);
        break;
      }
      case '/api/select':
        if (!targets.some((t) => t.id === data.id)) fail('Target unavailable');
        selected = data.id;
        save('selected', selected);
        break;
      case '/api/remove-target':
        targets = targets.filter((t) => t.id === 'echo' || t.id !== data.id);
        if (selected === data.id) selected = 'echo';
        save('targets', targets.slice(1));
        save('selected', selected);
        break;
      case '/api/clear':
        if (!['requests', 'history'].includes(data.kind)) fail('Unknown collection');
        db.prepare('DELETE FROM traffic WHERE kind=?').run(data.kind);
        if (data.kind === 'requests') {
          showSamples = false;
          save('examples', false);
        }
        break;
      case '/api/delete':
        db.prepare('DELETE FROM traffic WHERE id=?').run(data.id);
        break;
      case '/api/replay': {
        const item = find(data.id),
          target = targets.find((x) => x.id === data.target);
        if (!item || !target) fail('Request or target unavailable', 404);
        if (item.omitted) fail('Cannot replay an omitted body');
        const prepared = Object.hasOwn(data, 'draft') ? prepareDraft(item, data.draft, keys) : null;
        const started = performance.now();
        let response, error;
        try {
          const raw = await replay(prepared?.wire ?? item, target.url, { edited: !!prepared });
          response = {
            status: raw.status,
            duration: raw.duration,
            ...sanitize(raw, keys, { reflected: prepared?.reflected }),
          };
        } catch (e) {
          error = e.message;
        }
        const result = {
          ...item,
          ...prepared?.saved,
          id: randomUUID(),
          time: Date.now(),
          target,
          sourceId: item.sourceId || item.id,
          duration: response?.duration ?? Math.round(performance.now() - started),
          status: response?.status ?? 0,
          response,
          error,
        };
        store('history', result);
        return json(res, 200, result);
      }
      default:
        fail('Not found', 404);
    }
    broadcast();
    json(res, 200, state());
  });
  function close() {
    for (const res of streams) res.end();
    for (const server of [dashboard, capture, echo]) {
      server.close();
      server.closeAllConnections();
    }
    db.close();
  }
  try {
    echoPort = await listen(echo, echoPort);
    capturePort = await listen(capture, capturePort);
    samples = examples(capturePort);
    targets = [
      { id: 'echo', name: 'Local echo', url: 'http://localhost:' + echoPort },
      ...get('targets', []),
    ];
    selected = get('selected', 'echo');
    port = await listen(dashboard, port);
    return { port, capturePort, echoPort, close };
  } catch (error) {
    close();
    throw error;
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port, capturePort, echoPort } = await start({
    port: Number(process.env.PORT || 8787),
    capturePort: Number(process.env.CAPTURE_PORT || 8788),
    echoPort: Number(process.env.ECHO_PORT || 8789),
  });
  console.log(
    `Relaydeck   http://localhost:${port}\nCapture     http://localhost:${capturePort}\nLocal echo  http://localhost:${echoPort}`,
  );
}
