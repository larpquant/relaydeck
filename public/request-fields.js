// These headers belong to the HTTP client or the network hop.
export const managedHeader =
  /^(?:host|connection|accept-encoding|expect|keep-alive|proxy-connection|transfer-encoding|te|trailer|upgrade|content-length|proxy-authorization|forwarded|x-forwarded-.*|x-real-ip|content-encoding)$/i;

export function editableHeaders(headers) {
  const nominated = new Set(
    String(headers.connection || '')
      .toLowerCase()
      .split(',')
      .map((s) => s.trim()),
  );
  return Object.entries(headers).filter(
    ([name]) => !managedHeader.test(name) && !nominated.has(name.toLowerCase()),
  );
}

export function bodyKind(headers) {
  const type = headers
    .find(([name]) => name.trim().toLowerCase() === 'content-type')?.[1]
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (type === 'application/json' || type?.endsWith('+json')) return 'JSON';
  if (type === 'application/x-www-form-urlencoded') return 'Form data';
  return 'Text';
}
