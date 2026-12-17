import { validateHeaderName, validateHeaderValue } from 'node:http';
import { managedHeader, bodyKind } from './public/request-fields.js';
import { sanitize } from './redact.mjs';

function invalid(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function checkPairs(pairs, name, limit) {
  if (
    !Array.isArray(pairs) ||
    pairs.length > limit ||
    pairs.some(
      (pair) => !Array.isArray(pair) || pair.length !== 2 || pair.some((v) => typeof v !== 'string'),
    )
  ) {
    invalid('Expected up to ' + limit + ' ' + name + ' name and value pairs.');
  }
}

// Only the temporary wire object may contain unmasked replacement credentials.
export function prepareDraft(item, draft, keys) {
  if (!draft || typeof draft.body !== 'string')
    invalid('A request body is required. Use an empty string for no body.');
  if (Buffer.byteLength(draft.body) > 1024 * 1024) invalid('Body exceeds 1 MiB.', 413);
  checkPairs(draft.headers, 'header', 150);
  checkPairs(draft.query, 'query', 500);
  const headers = Object.create(null);
  let size = 0;
  for (const [input, value] of draft.headers) {
    const name = input.trim().toLowerCase();
    try {
      validateHeaderName(name);
      validateHeaderValue(name, value);
    } catch {
      invalid('Invalid header name or value. Check for spaces in names and line breaks in values.');
    }
    if (managedHeader.test(name))
      invalid('The HTTP client manages ' + name + '. Remove it to continue.');
    if (Object.hasOwn(headers, name))
      invalid('Duplicate header name. Combine its values or remove one row.');
    size += Buffer.byteLength(name + value) + 4;
    if (size > 16384) invalid('Headers exceed 16 KiB.', 413);
    headers[name] = value;
  }
  if (bodyKind(draft.headers) === 'JSON' && draft.body) {
    try {
      JSON.parse(draft.body);
    } catch {
      invalid('Invalid JSON. Fix the body before replaying.');
    }
  }
  const search = new URLSearchParams(draft.query).toString();
  const path = item.path.split('?')[0] + (search ? '?' + search : '');
  if (Buffer.byteLength(path) > 16384) invalid('Request URL exceeds 16 KiB.', 413);
  const wire = { method: item.method, path, body: draft.body, headers };
  const secrets = new Set();
  const remember = (value) => {
    if (JSON.isRawJSON(value)) value = value.rawJSON;
    if (value && typeof value === 'object') {
      for (const part of Object.values(value)) remember(part);
      return;
    }
    if (!value || typeof value !== 'string' || value === '[REDACTED]') return;
    secrets.add(value);
    const credential = /^(?:bearer|basic)\s+(.+)$/i.exec(value)?.[1];
    if (credential) secrets.add(credential);
  };
  const saved = sanitize(wire, keys, { remember });
  if (saved.omitted)
    invalid('Use a JSON or URL-encoded body with a matching Content-Type, or clear the body.');
  if (secrets.size > 100) invalid('Too many distinct sensitive values in this draft.');
  const reflected = [
    ...new Set(
      [...secrets].flatMap((s) => [
        s,
        encodeURIComponent(s.toWellFormed()),
        new URLSearchParams([['v', s]]).toString().slice(2),
      ]),
    ),
  ];
  return { wire, reflected, saved: { ...saved, edited: true, size: Buffer.byteLength(wire.body) } };
}
