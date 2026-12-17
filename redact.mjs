const MASK = '[REDACTED]';
const normalized = (key) =>
  String(key)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const sensitive = (key) =>
  /(?:authorization|cookie|password|passwd|passphrase|secret|token|apikey|apisecret|signature|credential|privatekey|sessionid|accesskey|signingkey|webhookkey|bearer|authkey|^key$|^xkey$|^auth$|^xauth$|^pwd$|^session$|^jwt$|^sig$|^xhubsignature|^xamzsecurity|^xgoogsignature|^stripekey$|^codeverifier$)/.test(
    normalized(key),
  );
const known =
  /\b(?:sk_(?:live|test)_[A-Za-z0-9_-]{8,}|sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{10,}|eyJ[\w-]{5,}\.[\w-]+\.[\w-]+|(?:Bearer|Basic)\s+[A-Za-z0-9._~+\/-]+=*)/gi;
const embedded =
  /([?&](?:key|sig|secret|password|auth|api[_-]?key|[\w-]*token|[\w-]*signature)=)[^&#\s]*/gi;

export function sanitize(
  { path = '/', headers = {}, body = '' },
  extraKeys = [],
  { remember = () => {}, reflected = [] } = {},
) {
  let redactions = 0;
  let omitted = false;
  const extras = new Set(extraKeys.map(normalized));
  const isSensitive = (key) => sensitive(key) || extras.has(normalized(key));
  const mask = (value) => {
    remember(value);
    redactions++;
    return MASK;
  };
  const scrub = (value) => {
    let clean = String(value);
    // A target may reflect credentials inside a URL or diagnostic string.
    for (const secret of reflected) {
      if (clean.includes(secret)) return mask(clean);
    }
    return clean
      .replace(embedded, (match, key) => key + mask(match.slice(key.length)))
      .replace(known, mask);
  };
  const params = (input) => {
    const p = new URLSearchParams(input);
    const out = new URLSearchParams();
    for (const [key, value] of p) out.append(scrub(key), isSensitive(key) ? mask(value) : scrub(value));
    return out.toString();
  };
  const question = path.indexOf('?');
  const pathname = question < 0 ? path : path.slice(0, question);
  const safePath =
    pathname
      .split('/')
      .map((segment) => {
        try {
          const decoded = decodeURIComponent(segment);
          const clean = scrub(decoded);
          return decoded === clean ? segment : encodeURIComponent(clean);
        } catch {
          return scrub(segment);
        }
      })
      .join('/') + (question < 0 ? '' : '?' + params(path.slice(question + 1)));
  const safeHeaders = Object.create(null);
  for (const [key, value] of Object.entries(headers))
    safeHeaders[key] = isSensitive(key) ? mask(value) : scrub(value);
  const type = String(
    Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '',
  )
    .split(';')[0]
    .trim()
    .toLowerCase();
  let safeBody = String(body);
  const encoding = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-encoding')?.[1];
  if (safeBody && encoding && encoding.toLowerCase() !== 'identity') {
    safeBody = '[OMITTED]';
    omitted = true;
  } else if (safeBody) {
    const looksLikeJSON =
      /^\s*[\[{]/.test(safeBody) &&
      ['', 'text/plain', 'application/x-www-form-urlencoded'].includes(type);
    if (type === 'application/json' || type.endsWith('+json') || looksLikeJSON) {
      try {
        const walk = (v, depth = 0) => {
          if (depth > 100) throw new Error('too deep');
          if (typeof v === 'string') return scrub(v);
          if (JSON.isRawJSON(v)) return reflected.includes(v.rawJSON) ? mask(v) : v;
          if (!v || typeof v !== 'object') return v;
          if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
          return Object.fromEntries(
            Object.entries(v).map(([k, x]) => [k, isSensitive(k) ? mask(x) : walk(x, depth + 1)]),
          );
        };
        // Preserve numeric lexemes, including identifiers larger than Number.MAX_SAFE_INTEGER.
        const parsed = JSON.parse(safeBody, (_key, value, context) =>
          typeof value === 'number' ? JSON.rawJSON(context.source) : value,
        );
        safeBody = JSON.stringify(walk(parsed));
      } catch {
        safeBody = '[OMITTED]';
        omitted = true;
      }
    } else if (type === 'application/x-www-form-urlencoded') safeBody = params(safeBody);
    else {
      // Free text can contain arbitrary credentials that cannot be reliably identified.
      safeBody = '[OMITTED]';
      omitted = true;
    }
  }
  return { path: safePath, headers: safeHeaders, body: safeBody, redactions, omitted };
}
