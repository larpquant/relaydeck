import { openEditor } from './editor.js';
import { editableHeaders } from './request-fields.js';
const $ = (s) => document.querySelector(s);
const icon = (name) => `<svg aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`;
document.querySelectorAll('[data-icon]').forEach((i) => (i.outerHTML = icon(i.dataset.icon)));
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const btn = (action, label, symbol, classes = 'icon') =>
  `<button type="button" class="${classes}" data-action="${action}" title="${esc(label)}" aria-label="${esc(label)}">${icon(symbol)}</button>`;
const prettySize = (n) => (n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB');
const time = (t) => new Date(t).toTimeString().slice(0, 8);
const badge = (m) => `<span class="method ${esc(m)}">${esc(m)}</span>`;
const reason = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Not Allowed',
  409: 'Conflict',
  422: 'Unprocessable',
  429: 'Rate Limited',
  500: 'Server Error',
  502: 'Bad Gateway',
  503: 'Unavailable',
};
const status = (s, full = false) =>
  `<span class="status ${!s || s >= 400 ? 'bad' : s >= 300 ? 'warn' : ''}"><i class="dot"></i>${s || 'Error'}${full && reason[s] ? ' ' + reason[s] : ''}</span>`;
const route = (path) => path.split('?')[0];
const query = (path) => [
  ...new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : ''),
];
const empty = (symbol, title, text, action = '') =>
  `<div class="empty">${icon(symbol)}<strong>${esc(title)}</strong><p>${esc(text)}</p>${action}</div>`;
const menu = $('#popover'),
  modal = $('#modal'),
  search = $('input[type=search]');
let state,
  view = 'requests',
  item,
  latestReplay,
  tab = 'Body',
  selected,
  filters = { method: '', status: '' },
  pretty = true,
  wrap = false,
  online = false,
  busy = false,
  toastTimeout,
  revision = 0,
  itemVersion = 0;
const currentTarget = () => state.targets.find((t) => t.id === state.selected) || state.targets[0];
const withAction = (action, text) => `<button data-action="${action}" class="outlined">${text}</button>`;
function toast(text) {
  $('#toast').textContent = text;
  $('#toast').classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => $('#toast').classList.remove('show'), 2700);
}
async function api(path, data) {
  const response = await fetch('/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'X-Relaydeck': '1', 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not complete request');
  return result;
}
async function update(path, data) {
  await api(path, data);
  await refresh();
}
async function refresh() {
  const version = ++revision;
  const fresh = await api('state');
  if (version !== revision) return;
  state = fresh;
  $('#url').textContent = state.endpoint;
  showListening();
  renderList();
  if (!state[view].some((r) => r.id === selected)) await select(filtered()[0]?.id, false);
  else if (item) renderBar();
}
function showListening() {
  const el = $('#listen'),
    off = !online || state?.paused;
  el.classList.toggle('off', !!off);
  el.disabled = !online;
  el.title = online ? (off ? 'Resume capture' : 'Pause capture') : 'Reconnecting';
  el.innerHTML =
    '<span class="dot"></span>' +
    (!online ? 'Reconnecting' : off ? 'Paused' : 'Listening') +
    icon(off ? 'play' : 'pause');
}
function filtered() {
  const term = search.value.toLowerCase().trim();
  return state[view].filter(
    (r) =>
      (!filters.method || filters.method === r.method) &&
      (!filters.status || filters.status === (r.status ? String(r.status)[0] : 'error')) &&
      (!term ||
        [r.method, r.path, r.status, r.target?.name, r.target?.url]
          .join(' ')
          .toLowerCase()
          .includes(term)),
  );
}
function renderList() {
  const entries = filtered(),
    active = filters.status || filters.method;
  $('#filter').classList.toggle('active', !!active);
  $('#collection').textContent = view === 'requests' ? 'Requests' : 'Replay history';
  $('#count').textContent = entries.length;
  $('.list-title button').disabled = !state[view].length;
  $('#list').innerHTML =
    entries
      .map(
        (
          r,
        ) => `<button class="row ${selected === r.id ? 'selected' : ''}" data-id="${r.id}" aria-pressed="${selected === r.id}" title="${esc(r.method + ' ' + r.path + (r.target ? ' → ' + r.target.url : ''))}">
     ${badge(r.method)}<span class="row-main"><span class="path">${esc(route(r.path))}</span><span class="sub">${r.edited ? icon('pencil') : ''}${time(r.time)} <b></b> ${r.duration} ms${r.target ? ' <b></b> ' + esc(r.target.name) : ''}</span></span>${status(r.status)}</button>`,
      )
      .join('') ||
    (active || search.value
      ? empty(
          'search',
          'No matches',
          'Try a different path or filter.',
          withAction('reset', 'Reset filters'),
        )
      : view === 'requests'
        ? empty(
            'radio',
            'Waiting for traffic',
            'Send a request to ' + state.endpoint,
            withAction('examples', 'Show examples'),
          )
        : empty(
            'history',
            'No replays yet',
            'Replay a captured request to see its result here.',
            withAction('traffic', 'View traffic'),
          ));
}
function changeFilter() {
  const next = filtered();
  if (!next.some((r) => r.id === selected)) select(next[0]?.id, false);
  else renderList();
  $('#list').scrollTop = 0;
}
async function select(id, inspect = true) {
  const version = ++itemVersion;
  latestReplay = null;
  selected = id;
  tab = view === 'history' ? 'Response' : 'Body';
  pretty = true;
  item = null;
  renderList();
  const detail = $('#detail');
  if (!id) {
    detail.innerHTML = empty(
      'inbox',
      state[view].length
        ? 'Select a request'
        : view === 'history'
          ? 'Replay results'
          : 'Ready to capture',
      state[view].length
        ? 'Choose a matching entry to inspect it.'
        : view === 'history'
          ? 'Responses and errors will appear here.'
          : 'Append any path to the capture endpoint to inspect an incoming request.',
      view === 'requests' && !state[view].length ? withAction('endpoint', 'Copy endpoint') : '',
    );
    $('.workspace').classList.remove('inspecting');
    return;
  }
  if (inspect) $('.workspace').classList.add('inspecting');
  try {
    const result = await api('item/' + id);
    if (version !== itemVersion) return;
    item = result;
    renderDetail();
  } catch (e) {
    if (version === itemVersion)
      detail.innerHTML = empty(
        'circle-x',
        'Unable to open request',
        e.message,
        withAction('traffic', 'Back to traffic'),
      );
  }
}
function changeView(next, id) {
  view = next;
  search.value = '';
  filters = { method: '', status: '' };
  $('.workspace').classList.remove('inspecting');
  document
    .querySelectorAll('[data-view]')
    .forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.title = 'Relaydeck — ' + (view === 'history' ? 'Replay history' : 'Traffic');
  select(id ?? state[view][0]?.id, !!id);
  $('#list').scrollTop = 0;
}
function renderDetail() {
  const r = item;
  $('#detail').innerHTML = `<div class="detail-top">
    <div class="request-line">
    ${btn('back', 'Back to list', 'arrow-left', 'icon back mobile')}${badge(r.method)}
    <span class="path" title="${esc(r.path)}">${esc(route(r.path))}</span>
    <button class="outlined push" data-action="curl" title="Copy sanitized cURL for selected target" aria-label="Copy as cURL">${icon('terminal')}Copy cURL</button>
    ${btn('more', 'More actions', 'ellipsis')}</div>
    <div class="meta">${status(r.status, true)}<span>${icon('timer')}${r.duration} ms</span><span>${icon('database')}${prettySize(r.size)}</span>
    <span class="timestamp" title="${esc(new Date(r.time).toLocaleString())}">${icon('clock')}${time(r.time)}</span>
    ${r.target ? `<span class="sample" title="${esc(r.target.url)}">${esc(r.target.name)}</span>` : r.sample ? '<span class="sample" title="Example request">Sample</span>' : ''}${r.edited ? '<span class="edited">Edited</span>' : ''}</div>
    <div class="tabs"></div></div>
    <div class="viewer-box"></div><div class="replay-bar"></div>`;
  renderViewer();
  renderBar();
}
function renderBar() {
  if (!item || !$('.replay-bar')) return;
  const target = currentTarget();
  $('.replay-bar').innerHTML = `<span class="replay-label">Replay to</span>
    <button class="destination outlined" title="${esc(target.url)}" data-action="targets">${icon(target.url.startsWith('https:') ? 'cloud' : 'monitor')}<span class="target-copy">${esc(target.name)}<small>${esc(target.url.replace(/^https?:\/\//, ''))}</small></span><span class="push"></span>${icon('chevron-down')}</button>
    <button class="outlined edit-button" data-action="edit" aria-label="Edit &amp; replay" title="Edit &amp; replay" ${busy || item.omitted ? 'disabled' : ''}>${icon('pencil')}<span>Edit &amp; replay</span></button>
    <button id="replay" class="primary" data-action="replay" ${busy || item.omitted ? 'disabled' : ''} title="${item.omitted ? 'Cannot replay an omitted body' : 'Replay to ' + esc(target.url)}">${icon('rotate-ccw')}${busy ? 'Sending…' : 'Replay'}</button>`;
}
function formatJSON(body) {
  try {
    const parsed = JSON.parse(body, (_key, value, context) =>
      typeof value === 'number' && JSON.rawJSON && context?.source
        ? JSON.rawJSON(context.source)
        : value,
    );
    return JSON.stringify(parsed, null, 2);
  } catch {
    return body;
  }
}
function highlight(line) {
  const token = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?|true|false|null/g;
  let pos = 0,
    out = '';
  for (const m of line.matchAll(token)) {
    const v = m[0];
    out += esc(line.slice(pos, m.index));
    pos = m.index + v.length;
    const type = v.includes('[REDACTED]')
      ? 'masked'
      : v.startsWith('"')
        ? line[pos] === ':'
          ? 'key'
          : 'str'
        : /[-0-9]/.test(v[0])
          ? 'num'
          : 'literal';
    out += '<span class="' + type + '">' + esc(v) + '</span>';
  }
  return out + esc(line.slice(pos));
}
function code(text, json) {
  const formatted = pretty && json && text.length < 150000 ? formatJSON(text) : text;
  if (formatted.length > 150000) return '<pre class="wrap big">' + esc(formatted) + '</pre>';
  return `<pre class="${wrap ? 'wrap' : ''}">${formatted
    .split('\n')
    .map(
      (s, i) =>
        `<span class="line"><span class="number">${i + 1}</span><span class="line-code">${json ? highlight(s) : esc(s)}</span></span>`,
    )
    .join('')}</pre>`;
}
function bodyData() {
  const r = tab === 'Response' ? (latestReplay || item).response : item;
  const type = r?.headers['content-type'] || '';
  const json = type.toLowerCase().includes('json') || (!r?.omitted && /^\s*[\[{]/.test(r?.body || ''));
  return { r, json, label: json ? 'JSON' : type.includes('urlencoded') ? 'Form data' : 'Text' };
}
function pairs(entries) {
  return (
    '<div class="kv">' +
    entries
      .map(
        ([k, v]) =>
          `<div class="pair"><span class="key">${esc(k)}</span><span class="${String(v).includes('[REDACTED]') ? 'masked' : ''}">${esc(v)}</span></div>`,
      )
      .join('') +
    '</div>'
  );
}
function renderViewer() {
  const r = latestReplay || item,
    q = query(r.path),
    h = Object.entries(r.headers);
  const redactions = r.redactions + (r.response?.redactions || 0);
  $('#detail .tabs').innerHTML =
    [['Body'], ['Headers', h.length], ['Query', q.length], ['Response']]
      .map(
        ([name, n]) =>
          `<button data-tab="${name}" class="${tab === name ? 'active' : ''}" aria-pressed="${tab === name}">${name}${n ? '<span class="tab-count">' + n + '</span>' : ''}</button>`,
      )
      .join('') +
    `<button class="secure" data-action="redaction" title="Redaction rules">${icon('shield-check')}${redactions} redacted</button>`;
  const box = $('.viewer-box');
  if (tab === 'Response' && r.error) {
    box.innerHTML = empty(
      'circle-x',
      'Replay failed',
      r.error + '. Check that ' + r.target.url + ' is reachable.',
      withAction('targets', 'Change target'),
    );
    return;
  }
  const entries = tab === 'Headers' ? h : tab === 'Query' ? q : null;
  const { r: source, json, label } = bodyData();
  const available = entries ? entries.length : source?.body && !source.omitted;
  const tools = available
    ? `<div class="code-tools">${entries ? '' : (json ? `<button data-action="pretty" class="toggle ${pretty ? 'active' : ''}">Pretty</button><button data-action="raw" class="toggle ${!pretty ? 'active' : ''}">Raw</button><span class="divider"></span>` : '') + btn('wrap', 'Wrap lines', 'wrap-text', 'icon' + (wrap ? ' active' : ''))}${btn('copy', 'Copy ' + tab.toLowerCase(), 'copy')}</div>`
    : '';
  const title = entries
    ? tab === 'Query'
      ? 'Query parameters'
      : 'Request headers'
    : tab === 'Response'
      ? (r.target ? 'Replay · ' + esc(r.target.name) : 'Capture response') + ' · ' + label
      : label;
  const responseStatus =
    tab === 'Response' && latestReplay && source
      ? status(source.status, true) + '<span>' + source.duration + ' ms</span>'
      : '';
  const responseHeaders =
    tab === 'Response' && source
      ? `<button data-action="response-headers" class="outlined">Headers</button>`
      : '';
  const content = entries
    ? entries.length
      ? pairs(entries)
      : empty('list-filter', 'No query parameters', 'This URL has no query string.')
    : source?.omitted
      ? empty(
          'shield-alert',
          'Body omitted',
          'Unsupported, encoded or invalid payloads are discarded before storage.',
        )
      : !available
        ? empty(
            'braces',
            'No body',
            'This ' + (tab === 'Body' ? 'request' : 'response') + ' has an empty body.',
          )
        : code(source.body, json);
  box.innerHTML = `<div class="toolbar">${icon(entries ? 'list-filter' : json ? 'braces' : 'file-code')}${title}${responseStatus}${responseHeaders}${tools}</div><div class="viewer">${content}</div>`;
}
function popup(anchor, html) {
  menu.innerHTML = html;
  menu.showPopover();
  const rect = anchor.getBoundingClientRect(),
    w = menu.offsetWidth,
    h = menu.offsetHeight;
  menu.style.left = Math.max(10, Math.min(innerWidth - w - 10, rect.right - w)) + 'px';
  menu.style.top =
    (rect.bottom + 8 + h < innerHeight ? rect.bottom + 6 : Math.max(10, rect.top - h - 6)) + 'px';
}
function dialog(title, content, submit) {
  modal.innerHTML = `<div class="modal-head"><h2>${esc(title)}</h2>${btn('close', 'Close', 'x')}</div><div class="modal-body">${content}<div class="form-error" role="alert"></div></div>`;
  if (!modal.open) modal.showModal();
  const form = modal.querySelector('form');
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector('[type=submit]');
      button.disabled = true;
      try {
        await submit(new FormData(form));
        modal.close();
      } catch (e) {
        $('.form-error').textContent = e.message;
        button.disabled = false;
      }
    };
}
function actions(text, danger = false) {
  return `<div class="actions"><button type="button" data-action="close" class="outlined">Cancel</button><button class="primary ${danger ? 'danger' : ''}" type="submit">${esc(text)}</button></div>`;
}
function settings() {
  dialog(
    'Settings',
    `<div class="setting-row"><div><h3>Sample requests</h3>Hidden automatically on your first capture.</div>${withAction('examples', state.showSamples ? 'Hide' : 'Show')}</div>
   <div class="setting-row"><div><h3>Replay targets</h3>Choose a local port or HTTPS staging URL.</div>${withAction('add', 'Add target')}</div>
   ${state.targets.map((t) => `<div class="target-item">${icon(t.id === 'echo' ? 'monitor' : 'server')}<span>${esc(t.name)}<small>${esc(t.url)}</small></span><span class="push"></span>${t.id !== 'echo' ? `<button class="icon" data-remove="${t.id}" title="Remove target" aria-label="Remove ${esc(t.name)}">${icon('trash-2')}</button>` : ''}</div>`).join('')}
   <h3 class="space">Local storage</h3><p>Relaydeck keeps the latest 250 requests and 100 replays on this computer. Clear each list separately with its trash button.</p>
   <p>Capture accepts JSON and URL-encoded forms up to 1 MiB. Use the capture port only when forwarding webhooks.</p>`,
  );
}
function addTarget() {
  dialog(
    'Add replay target',
    `<form><label for="name">Target name</label><input class="field" id="name" name="name" required maxlength="40" placeholder="Local API" autocomplete="off">
    <label for="base">Base URL</label><input class="field" type="url" id="base" name="url" required maxlength="500" placeholder="http://localhost:3000" autocomplete="off">
    <p class="space">Use HTTP on loopback or HTTPS for staging. The captured path and query are appended to this URL. Only add destinations you trust.</p>${actions('Save target')}</form>`,
    async (data) => {
      await update('targets', Object.fromEntries(data));
      toast('Replay target selected');
    },
  );
}
function rules() {
  dialog(
    'Automatic redaction',
    `<p>Detected secrets are replaced with <code>[REDACTED]</code> before saving. Masked headers are excluded from replays. Masked query and body values stay replaced.</p>
   <h3>Built-in rules</h3><p>Authorization, cookies, API keys, passwords, signatures, secrets and token fields in headers, query parameters, JSON and forms. Unrecognized secrets can still appear.</p>
   <form><label for="keys">Additional field names</label><textarea id="keys" name="keys" rows="3" placeholder="customer_email, account_id">${esc(state.keys.join(', '))}</textarea>
   <p class="space">Separate names with commas. Changes apply to future captures, drafts and replay responses.</p>${actions('Save rules')}</form>`,
    async (data) => {
      await update('keys', {
        keys: data
          .get('keys')
          .split(/[,\n]/)
          .map((x) => x.trim())
          .filter(Boolean),
      });
      toast('Redaction rules saved');
    },
  );
}
async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Copied to clipboard');
  } catch {
    dialog('Copy text', '<textarea readonly rows="8">' + esc(value) + '</textarea>');
    modal.querySelector('textarea').select();
  }
}
function curl() {
  if (item.omitted) return toast('Cannot copy a request with an omitted body');
  const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
  const parts = ['curl --globoff -X ' + quote(item.method), quote(currentTarget().url + item.path)];
  for (const [k, v] of editableHeaders(item.headers)) {
    if (!/^(authorization|cookie|cookie2)$/i.test(k) && !v.includes('[REDACTED]'))
      parts.push('-H ' + quote(k + ': ' + v));
  }
  if (item.body) parts.push('--data-raw ' + quote(item.body));
  return copy(parts.join(' '));
}
async function send() {
  if (busy || !item || item.omitted) return;
  busy = true;
  renderBar();
  const id = item.id;
  try {
    const result = await api('replay', { id, target: currentTarget().id });
    await refresh();
    if (selected === id) {
      if (view === 'history') await select(result.id);
      else {
        latestReplay = result;
        tab = 'Response';
        renderViewer();
      }
    }
    toast(result.error || 'Replayed · ' + result.status + ' · ' + result.duration + ' ms');
  } finally {
    busy = false;
    renderBar();
  }
}
function showFilters(anchor) {
  const options = (key, values) =>
    values
      .map(
        ([v, label]) =>
          `<button data-filter="${key}" data-value="${v}" class="${filters[key] === v ? 'chosen' : ''}">${label}${filters[key] === v ? icon('check') : ''}</button>`,
      )
      .join('');
  popup(
    anchor,
    '<div class="label">Method</div>' +
      options('method', [
        ['', 'All methods'],
        ...[...new Set(state[view].map((x) => x.method))].map((m) => [m, esc(m)]),
      ]) +
      '<hr><div class="label">Status</div>' +
      options('status', [
        ['', 'All statuses'],
        ['2', '2xx Success'],
        ['3', '3xx Redirect'],
        ['4', '4xx Client error'],
        ['5', '5xx Server error'],
        ['error', 'Network error'],
      ]) +
      '<hr>' +
      withAction('reset', 'Reset filters'),
  );
}
async function act(b) {
  const action = b.dataset.action;
  if (menu.matches(':popover-open')) menu.hidePopover();
  if (!state) return;
  if (b.dataset.id) return select(b.dataset.id);
  if (b.dataset.view) return changeView(b.dataset.view);
  if (b.dataset.tab) {
    tab = b.dataset.tab;
    renderViewer();
    return;
  }
  if (b.dataset.filter) {
    filters[b.dataset.filter] = b.dataset.value;
    changeFilter();
    return;
  }
  if (b.dataset.target) {
    await update('select', { id: b.dataset.target });
    return;
  }
  if (b.dataset.remove) {
    await update('remove-target', { id: b.dataset.remove });
    settings();
    return;
  }
  switch (action) {
    case 'endpoint':
      return copy(state.endpoint);
    case 'traffic':
      return changeView('requests');
    case 'back':
      $('.workspace').classList.remove('inspecting');
      break;
    case 'close':
      modal.close();
      break;
    case 'pause':
      await update('pause', { paused: !state.paused });
      toast(state.paused ? 'Capture paused · incoming requests return 503' : 'Listening for requests');
      break;
    case 'filter':
      return showFilters(b);
    case 'reset':
      search.value = '';
      filters = { method: '', status: '' };
      changeFilter();
      break;
    case 'examples':
      modal.close();
      await update('examples', { show: !state.showSamples });
      changeView('requests');
      break;
    case 'settings':
      return settings();
    case 'redaction':
      return rules();
    case 'add':
      return addTarget();
    case 'targets':
      return popup(
        b,
        state.targets
          .map(
            (t) =>
              `<button data-target="${t.id}" class="${t.id === state.selected ? 'chosen' : ''}">${icon(t.url.startsWith('https:') ? 'cloud' : 'monitor')}<span>${esc(t.name)}<small>${esc(t.url)}</small></span>${t.id === state.selected ? icon('check') : ''}</button>`,
          )
          .join('') +
          '<hr><button data-action="add">' +
          icon('plus') +
          'Add target</button><button data-action="settings">' +
          icon('settings') +
          'Manage targets</button>',
      );
    case 'more':
      return popup(
        b,
        (item.sourceId && state.requests.some((r) => r.id === item.sourceId)
          ? '<button data-action="original">' + icon('arrow-left') + 'View original</button>'
          : '') +
          '<button data-action="path">' +
          icon('link') +
          'Copy path</button><button data-action="export">' +
          icon('download') +
          'Export JSON</button><hr>' +
          (item.sample && view === 'requests'
            ? '<button data-action="examples">Hide samples</button>'
            : '<button class="danger" data-action="delete">' +
              icon('trash-2') +
              'Delete entry</button>'),
      );
    case 'delete': {
      const id = item.id;
      return dialog(
        'Delete entry?',
        `<form><p>This will remove this entry from local storage.</p>${actions('Delete', true)}</form>`,
        () => update('delete', { id }),
      );
    }
    case 'clear': {
      const kind = view,
        label = kind === 'requests' ? 'requests' : 'replay history';
      return dialog(
        'Clear ' + label + '?',
        `<form><p>This removes all ${label} from this list, including entries hidden by filters. The other list will be kept.</p>${actions('Clear ' + label, true)}</form>`,
        () => update('clear', { kind }),
      );
    }
    case 'path':
      return copy(item.path);
    case 'export': {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(item, null, 2)], { type: 'application/json' }),
      );
      a.download = 'relaydeck-' + item.id + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      break;
    }
    case 'curl':
      return curl();
    case 'copy': {
      const { r, json } = bodyData();
      return copy(
        tab === 'Headers'
          ? Object.entries(item.headers)
              .map(([k, v]) => k + ': ' + v)
              .join('\n')
          : tab === 'Query'
            ? item.path.slice(item.path.indexOf('?') + 1)
            : json && pretty
              ? formatJSON(r.body)
              : r.body,
      );
    }
    case 'response-headers':
      return dialog('Response headers', pairs(Object.entries((latestReplay || item).response.headers)));
    case 'pretty':
    case 'raw':
      pretty = action === 'pretty';
      renderViewer();
      break;
    case 'wrap':
      wrap = !wrap;
      renderViewer();
      break;
    case 'original':
      return changeView('requests', item.sourceId);
    case 'edit': {
      const source = item;
      return openEditor({
        item: source,
        targets: state.targets,
        selected: currentTarget().id,
        initialTab: tab,
        query,
        formatJSON,
        icon,
        esc,
        badge,
        prettySize,
        send: async (draft, target) => {
          const result = await api('replay', { id: source.id, target, draft });
          await refresh().catch(() => {});
          changeView('history', result.id);
          toast(result.error || 'Draft replayed · ' + result.status + ' · ' + result.duration + ' ms');
        },
      });
    }
    case 'replay':
      return send();
  }
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (button && !(button.form && button.type === 'submit'))
    act(button).catch((err) => {
      if (modal.open) $('.form-error').textContent = err.message;
      else toast(err.message);
    });
});
search.addEventListener('input', () => {
  if (state) changeFilter();
});
document.addEventListener('keydown', (e) => {
  if (modal.open || $('#editor')?.open || !state || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === '/' && document.activeElement !== search) {
    e.preventDefault();
    search.focus();
  } else if (e.key === 'Escape' && document.activeElement === search) {
    search.value = '';
    search.blur();
    changeFilter();
  } else if (
    ['ArrowDown', 'ArrowUp'].includes(e.key) &&
    !menu.matches(':popover-open') &&
    document.activeElement !== search
  ) {
    const entries = filtered(),
      index = entries.findIndex((x) => x.id === selected);
    const next = entries[index + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) {
      e.preventDefault();
      select(next.id);
      $('.row.selected')?.scrollIntoView({ block: 'nearest' });
    }
  }
});
function paint() {
  const canvas = $('#wave'),
    ctx = canvas.getContext('2d'),
    w = canvas.clientWidth,
    h = canvas.clientHeight,
    dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  const start = Math.max(190, w * 0.26),
    width = w - start;
  if (width <= 0) return;
  const pulse = (x, c, s) => Math.exp(-((x - c) ** 2) / (s * s));
  const glow = ctx.createRadialGradient(w * 0.74, h * 0.52, 0, w * 0.74, h * 0.52, width * 0.46);
  glow.addColorStop(0, '#7748fc2b');
  glow.addColorStop(1, '#5540aa00');
  ctx.fillStyle = glow;
  ctx.fillRect(start, 0, width, h);
  ctx.globalCompositeOperation = 'lighter';
  for (let j = 0; j < 52; j++) {
    const t = j / 51;
    const grad = ctx.createLinearGradient(start, 0, w, 0);
    grad.addColorStop(0, '#7451ff00');
    grad.addColorStop(0.27, '#6442e55a');
    grad.addColorStop(0.54, '#9954ffb0');
    grad.addColorStop(0.71, '#854ffee0');
    grad.addColorStop(0.86, '#476bfdab');
    grad.addColorStop(1, '#477fff66');
    ctx.strokeStyle = grad;
    ctx.globalAlpha = 0.25 + 0.37 * (1 - t) ** 2;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let px = 0; px <= width + 2; px += 1.25) {
      const x = px / width;
      const a = 0.08 * pulse(x, 0.32, 0.16) + 0.38 * pulse(x, 0.61, 0.14) + 0.26 * pulse(x, 0.9, 0.13);
      const y =
        0.52 +
        a * Math.sin(x * 25.5 - 1.28 + t * 3.4 + 1.4 * Math.sin(x * 8 + t * 1.8)) +
        0.047 * Math.sin(x * 17 + t * 4.8) +
        0.032 * Math.cos(42 * x + t * 3);
      ctx.lineTo(start + px, h * y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
new ResizeObserver(paint).observe($('.endpoint'));
const stream = new EventSource('/api/stream');
stream.onmessage = () => {
  online = true;
  refresh().catch((e) => toast(e.message));
};
stream.onerror = () => {
  online = false;
  showListening();
};
