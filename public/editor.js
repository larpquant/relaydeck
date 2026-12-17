import { bodyKind, editableHeaders } from './request-fields.js';

export function openEditor({
  item,
  targets,
  selected,
  initialTab,
  query,
  formatJSON,
  icon,
  esc,
  badge,
  prettySize,
  send,
}) {
  const dialog = document.createElement('dialog');
  dialog.id = 'editor';
  dialog.setAttribute('aria-labelledby', 'draft-title');
  const tabs = ['Body', 'Headers', 'Query'];
  const original = { Headers: editableHeaders(item.headers), Query: query(item.path) };
  const initialBody =
    item.body.length < 150000 && bodyKind(original.Headers) === 'JSON'
      ? formatJSON(item.body)
      : item.body;
  const path = item.path.split('?')[0];
  const el = (selector) => dialog.querySelector(selector);
  let pending = false;
  dialog.innerHTML = `
    <div class="modal-head"><h2 id="draft-title">${icon('pencil')}Edit &amp; replay</h2>
      <button class="icon" aria-label="Close editor" data-close>${icon('x')}</button></div>
    <div class="draft-summary">${badge(item.method)}<span class="path" title="${esc(path)}">${esc(path)}</span>
      <button id="restore">${icon('rotate-ccw')}Reset draft</button></div>
    <div class="tabs">${tabs.map((name) => `<button data-section="${name}">${name}<span class="tab-count"></span></button>`).join('')}</div>
    <div class="draft-pane" id="Body">
      <div class="draft-tools"><span id="body-info"></span><button id="format">${icon('braces')}Format JSON</button></div>
      <textarea aria-label="Request body" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" placeholder="Enter JSON or URL-encoded form data"></textarea>
    </div>
    ${['Headers', 'Query']
      .map(
        (name) => `<div class="draft-pane" id="${name}" hidden>
      <div class="draft-tools"><span>${name === 'Headers' ? 'Managed headers are set automatically. Masked headers are skipped.' : 'Enter decoded values. Repeated names are supported.'}</span></div>
      <div class="fields"></div><button class="outlined add-row">${icon('plus')}Add ${name === 'Headers' ? 'header' : 'parameter'}</button>
    </div>`,
      )
      .join('')}
    <div class="draft-note">${icon('shield-check')}<span>The original stays unchanged. New values go to the target. Detected secrets are masked in history.</span></div>
    <div class="form-error" role="alert"></div>
    <div class="replay-bar">
      <select aria-label="Replay target">${targets.map((t) => `<option value="${esc(t.id)}" ${t.id === selected ? 'selected' : ''}>${esc(t.name)} · ${esc(t.url)}</option>`).join('')}</select>
      <button class="outlined" data-close>Cancel</button>
      <button class="primary" id="send-draft">${icon('send')}Replay draft</button></div>`;
  document.body.append(dialog);
  const body = el('textarea'),
    error = el('.form-error'),
    submit = el('#send-draft');
  function show(name) {
    for (const entry of tabs) {
      const active = entry === name,
        button = el('[data-section="' + entry + '"]');
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      el('#' + entry).hidden = !active;
    }
  }
  function pairs(name) {
    return [...el('#' + name + ' .fields').children].map((row) => [
      row.children[0].value,
      row.children[1].value,
    ]);
  }
  function update() {
    const kind = bodyKind(pairs('Headers'));
    const wireBody = body.value === initialBody ? item.body : body.value;
    el('#body-info').textContent =
      (kind === 'Text' ? 'Set Content-Type in Headers for JSON or forms' : kind) +
      ' · ' +
      prettySize(new TextEncoder().encode(wireBody).length);
    el('#format').hidden = kind !== 'JSON';
    let dirty = false;
    for (const name of tabs) {
      const button = el('[data-section="' + name + '"]');
      const rows = name === 'Body' ? null : pairs(name);
      const changed = rows
        ? JSON.stringify(rows) !== JSON.stringify(original[name])
        : body.value !== initialBody;
      button.classList.toggle('changed', changed);
      button.querySelector('span').textContent = rows ? rows.length : '';
      dirty ||= changed;
    }
    el('#restore').disabled = !dirty;
    error.textContent = '';
  }
  function addRow(name, [key = '', value = ''] = []) {
    const row = document.createElement('div');
    row.className = 'draft-row';
    const label = name === 'Headers' ? 'Header' : 'Parameter';
    row.innerHTML = `<input class="field" aria-label="${label} name" placeholder="Name" spellcheck="false" autocomplete="off" autocapitalize="off"><input class="field" aria-label="${label} value" placeholder="Value" spellcheck="false" autocomplete="off" autocapitalize="off"><button class="icon" aria-label="Remove ${label.toLowerCase()}">${icon('trash-2')}</button>`;
    row.children[0].value = key;
    row.children[1].value = value;
    row.lastElementChild.onclick = () => {
      row.remove();
      update();
    };
    el('#' + name + ' .fields').append(row);
    return row.firstElementChild;
  }
  function reset() {
    body.value = initialBody;
    for (const name of ['Headers', 'Query']) {
      el('#' + name + ' .fields').replaceChildren();
      for (const pair of original[name]) addRow(name, pair);
    }
    update();
  }
  function validateJSON() {
    if (body.value && bodyKind(pairs('Headers')) === 'JSON') {
      try {
        JSON.parse(body.value);
      } catch (e) {
        show('Body');
        const location = e.message.match(/line \d+ column \d+/)?.[0];
        error.textContent =
          'Invalid JSON' + (location ? ' at ' + location : '') + '. Fix the request body to continue.';
        body.focus();
        return false;
      }
    }
    return true;
  }
  for (const button of dialog.querySelectorAll('[data-section]'))
    button.onclick = () => show(button.dataset.section);
  for (const button of dialog.querySelectorAll('[data-close]')) button.onclick = () => dialog.close();
  for (const button of dialog.querySelectorAll('.add-row'))
    button.onclick = () => {
      addRow(button.parentElement.id).focus();
      update();
    };
  el('#restore').onclick = reset;
  el('#format').onclick = () => {
    if (validateJSON()) {
      body.value = formatJSON(body.value);
      update();
    }
  };
  dialog.oninput = update;
  dialog.oncancel = (e) => {
    if (pending) e.preventDefault();
  };
  dialog.onclose = () => dialog.remove();
  dialog.onclick = (e) => e.stopPropagation();
  submit.onclick = async () => {
    if (pending || !validateJSON()) return;
    const headers = pairs('Headers').filter(([k, v]) => k || v);
    const params = pairs('Query').filter(([k, v], i) => k || v || original.Query[i]?.[0] === '');
    const names = new Set();
    for (const [key] of headers) {
      const name = key.trim().toLowerCase();
      if (!name || names.has(name)) {
        show('Headers');
        error.textContent = name
          ? 'Duplicate header name. Combine the values or remove one row.'
          : 'Enter a name for each header.';
        return;
      }
      names.add(name);
    }
    const draft = { headers, query: params, body: body.value === initialBody ? item.body : body.value };
    pending = true;
    dialog.inert = true;
    submit.textContent = 'Sending…';
    try {
      await send(draft, el('select').value);
      dialog.close();
    } catch (e) {
      error.textContent = e.message;
      submit.innerHTML = icon('send') + 'Replay draft';
    } finally {
      pending = false;
      dialog.inert = false;
    }
  };
  reset();
  show(tabs.includes(initialTab) ? initialTab : 'Body');
  dialog.showModal();
}
