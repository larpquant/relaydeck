import http from 'node:http';
import { managedHeader } from './public/request-fields.js';
import { isIPv4 } from 'node:net';
import https from 'node:https';
import { performance } from 'node:perf_hooks';

const MAX_RESPONSE = 1024 * 1024;
const TIMEOUT = 10000;
export function validateTarget(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Invalid target URL');
  }
  if (url.username || url.password || url.href.includes('?') || url.href.includes('#'))
    throw new Error('Target URL cannot contain credentials, a query, or a fragment');
  if (
    url.protocol !== 'https:' &&
    !(
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' ||
        url.hostname === '[::1]' ||
        (isIPv4(url.hostname) && url.hostname.startsWith('127.')))
    )
  )
    throw new Error('Target must use HTTPS or HTTP on loopback');
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export async function replay(
  { method, path, headers = {}, body, omitted },
  target,
  { edited = false } = {},
) {
  if (omitted) throw new Error('Cannot replay an omitted body');
  const base = validateTarget(target);
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('\\') ||
    /[\r\n#]/.test(path)
  )
    throw new Error('Invalid captured path');
  const pathname = path.split('?')[0];
  for (const segment of pathname.split('/')) {
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error('Invalid captured path');
    }
    if (decoded === '.' || decoded === '..' || /[/\\]/.test(decoded))
      throw new Error('Invalid captured path');
  }
  const url = new URL(base + path);
  const clean = {};
  const connection = Object.entries(headers).find(([k]) => k.toLowerCase() === 'connection');
  const nominated = new Set(
    String(connection?.[1] ?? '')
      .toLowerCase()
      .split(',')
      .map((x) => x.trim()),
  );
  for (const [key, value] of Object.entries(headers)) {
    if (
      managedHeader.test(key) ||
      (!edited && /^(?:authorization|cookie|cookie2)$/i.test(key)) ||
      nominated.has(key.toLowerCase()) ||
      /\[REDACTED\]/i.test(String(value))
    )
      continue;
    clean[key] = value;
  }
  if (body) clean['content-length'] = Buffer.byteLength(body);
  const start = performance.now();
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = (url.protocol === 'https:' ? https : http).request(
        url,
        { method, headers: clean, signal: AbortSignal.timeout(TIMEOUT) },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_RESPONSE) {
              res.destroy(new Error('Response exceeds size limit'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('error', () => reject(new Error('Replay response failed or exceeded size limit')));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              duration: Math.round(performance.now() - start),
              headers: Object.fromEntries(
                Object.entries(res.headers).map(([k, v]) => [
                  k,
                  Array.isArray(v) ? v.join(', ') : String(v ?? ''),
                ]),
              ),
              body: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      req.on('upgrade', (_res, socket) => {
        socket.destroy();
        reject(new Error('Protocol upgrades are unsupported'));
      });
      req.on('error', (e) =>
        reject(
          new Error(
            e.name === 'AbortError'
              ? 'Replay timed out'
              : e.code === 'ECONNREFUSED'
                ? 'Connection refused'
                : 'Replay request failed',
          ),
        ),
      );
      if (body != null) req.write(body);
      req.end();
    } catch {
      req?.destroy();
      reject(new Error('Invalid replay request'));
    }
  });
}
