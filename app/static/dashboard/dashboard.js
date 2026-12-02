(() => {
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- toast ---------- */
let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (bad ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, bad ? 5000 : 3200);
}

/* ---------- admin session ---------- */
const IDLE_MS = 15 * 60 * 1000;
let pin = null, lastUse = 0;
const unlocked = () => !!pin && Date.now() - lastUse < IDLE_MS;
const touch = () => { lastUse = Date.now(); };
function refreshBtn() {
  const b = $('#btn-settings');
  b.classList.toggle('on', unlocked());
  b.title = unlocked() ? 'Settings (admin unlocked)' : 'Settings (admin PIN required)';
}
function lock() { pin = null; refreshBtn(); }
setInterval(() => { if (pin && !unlocked()) lock(); }, 30000);

async function adminFetch(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), 'X-Admin-Pin': pin || '' } });
  if (res.status === 403 || res.status === 429) lock();
  else touch();
  return res;
}
async function adminJson(url, opts = {}) {
  const res = await adminFetch(url, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}
async function errorText(res) {
  try {
    const j = await res.json();
    return j.detail || j.error || res.statusText;
  } catch { return res.statusText; }
}

function ensure() {
  if (unlocked()) { touch(); return Promise.resolve(true); }
  return askPin();
}

function askPin() {
  return new Promise(async resolve => {
    const dlg = $('#pin-dialog');
    let status = { configured: true };
    try { status = await (await fetch('/api/admin/status')).json(); } catch { /* assume configured */ }
    dlg.innerHTML = `
      <form class="pin-form" autocomplete="off">
        <h2 id="pin-title">Admin PIN</h2>
        <p>${status.configured ? 'The settings for both tools need the admin PIN. The same PIN is used to delete records.'
          : 'No admin PIN is set. Add <code>ADMIN_PIN</code> to the container environment and restart it.'}</p>
        ${status.configured ? '<input type="password" name="pin" aria-label="Admin PIN" autocomplete="off" required>' : ''}
        <p class="pin-err" role="alert"></p>
        <div class="pin-actions">
          <button type="button" class="btn ghost" data-cancel>${status.configured ? 'Cancel' : 'Close'}</button>
          ${status.configured ? '<button type="submit" class="btn primary">Unlock</button>' : ''}
        </div>
      </form>`;
    let done = false;
    const finish = v => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    dlg.onclose = () => finish(false);
    $('[data-cancel]', dlg).onclick = () => finish(false);
    const form = $('form', dlg), input = $('input', dlg);
    form.onsubmit = async e => {
      e.preventDefault();
      const err = $('.pin-err', dlg), val = input.value;
      const res = await fetch('/api/admin/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: val }),
      });
      if (res.ok) { pin = val; touch(); refreshBtn(); finish(true); }
      else { err.textContent = await errorText(res); input.select(); }
    };
    dlg.showModal();
    if (input) setTimeout(() => input.focus(), 0);
  });
}

/* ---------- settings dialog ---------- */
async function openSettings() {
  if (!(await ensure())) return;
  const dlg = $('#admin-dialog');
  try { await renderPanel(dlg); } catch (err) { console.error(err); return toast('Could not load settings.', true); }
  if (!dlg.open) dlg.showModal();
  refreshBtn();
}

const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const monthLabel = v => {
  if (!v || v === 'all') return 'All months';
  const [y, m] = v.split('-');
  return new Date(+y, +m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

function button(text, cls, onclick) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls; b.textContent = text;
  b.onclick = onclick;
  return b;
}
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}
function hintSpan(text) {
  const s = document.createElement('span');
  s.className = 'hint'; s.textContent = text;
  return s;
}
function hintDiv(text) {
  const d = document.createElement('div');
  d.className = 'hint'; d.style.padding = '.6rem 0'; d.textContent = text;
  return d;
}

async function renderPanel(dlg) {
  const status = await fetch('/api/admin/status').then(r => r.json());
  dlg.innerHTML = `
    <div class="d-head">
      <div><h2 id="adm-title">Settings</h2><p>One admin PIN controls both workspaces. Editing a record never needs the PIN.</p></div>
      <button type="button" class="icon-btn" data-close aria-label="Close">×</button>
    </div>
    <div class="d-body" id="adm-body"><p class="hint">Loading…</p></div>
    <div class="d-actions">
      <button type="button" class="btn ghost" id="adm-lock">Lock admin</button>
      <span class="spacer"></span>
      <button type="button" class="btn primary" data-close>Done</button>
    </div>`;
  await renderBody(dlg, status);
}

async function renderBody(dlg, status) {
  const body = $('#adm-body', dlg);
  const [pharmacies, drugs, clinReport, nmMonths] = await Promise.all([
    adminJson('/api/pharmacies/admin'),
    adminJson('/api/nearmiss/admin/drugs'),
    fetch('/api/clinical/report?month=all', { cache: 'no-store' }).then(r => r.json()),
    fetch('/api/nearmiss/months', { cache: 'no-store' }).then(r => r.json()),
  ]);
  body.innerHTML = `
    ${status.default_pin ? '<div class="banner">The admin PIN is still the default. Change <code>ADMIN_PIN</code> in the compose file and restart.</div>' : ''}
    <section class="adm-card">
      <h3>Pharmacies</h3>
      <p>One list for both forms. Select two or more duplicates and merge them; all clinical and near-miss records move to the target.</p>
      <form id="ph-add" class="adm-row">
        <input id="ph-name" type="text" maxlength="120" placeholder="Pharmacy name" aria-label="Pharmacy name" style="flex:1;min-width:14rem">
        <button class="btn primary" type="submit">Add</button>
      </form>
      <div id="ph-list" class="scroll-list"></div>
      <div class="adm-row" style="margin-top:.5rem">
        <div class="field" style="flex:1;min-width:14rem"><label for="ph-target">Merge selected into</label>
          <select id="ph-target">${pharmacies.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('') || '<option value="">No pharmacies yet</option>'}</select></div>
        <button type="button" class="btn danger" id="ph-merge">Merge selected</button>
      </div>
    </section>

    <section class="adm-card">
      <h3>Drug list</h3>
      <p>The same list is used by clinical interventions and near misses.</p>
      <form id="drug-add" class="adm-row">
        <input id="drug-one" type="text" maxlength="200" placeholder="e.g. METFORMIN TAB 500MG (BRAND)/100PK" aria-label="Drug name" style="flex:1;min-width:14rem">
        <button class="btn primary" type="submit">Add</button>
      </form>
      <details><summary style="cursor:pointer;font-weight:600">Add several at once</summary>
        <div style="margin-top:.6rem"><textarea id="drug-many" placeholder="One drug per line" aria-label="Drugs, one per line"></textarea>
        <div class="adm-row" style="margin-top:.5rem"><button type="button" class="btn ghost" id="drug-add-all">Add all</button></div></div>
      </details>
      <div id="drug-result" class="hint"></div>
      <input id="drug-q" type="search" placeholder="Search the drug list…" aria-label="Search drugs">
      <div id="drug-info" class="hint"></div>
      <div id="drug-list" class="scroll-list"></div>
    </section>

    <section class="adm-card">
      <h3>Backup</h3>
      <p>Download every record and both lists in one file. Restoring replaces all current data with the backup.</p>
      <div class="adm-row">
        <button type="button" class="btn ghost" id="backup-download">Download full backup</button>
        <label class="btn ghost">Restore from backup<input type="file" id="backup-file" accept="application/json,.json" hidden></label>
      </div>
    </section>

    <section class="adm-card danger">
      <h3>Delete records in bulk</h3>
      <p>Permanently removes records that match the tool, month and pharmacy below.</p>
      <div class="grid2">
        <div class="field"><label for="bulk-type">Tool</label>
          <select id="bulk-type"><option value="clinical">Clinical intervention</option><option value="nearmiss">Near miss</option></select></div>
        <div class="field"><label for="bulk-month">Month</label><select id="bulk-month"></select></div>
        <div class="field"><label for="bulk-ph">Pharmacy</label><select id="bulk-ph"></select></div>
      </div>
      <div class="adm-row"><button type="button" class="btn ghost" id="bulk-find">Find matching records</button></div>
      <div id="bulk-confirm" hidden>
        <p id="bulk-found"></p>
        <div class="field"><label for="bulk-word">Type DELETE to confirm</label><input id="bulk-word" type="text" autocomplete="off"></div>
        <div class="adm-row"><button type="button" class="btn danger" id="bulk-delete" disabled>Delete these records</button></div>
      </div>
    </section>`;

  bindPharmacies(body, pharmacies);
  bindDrugs(body, drugs);
  bindBackup(body);
  bindBulk(body, pharmacies, clinReport.options.months, nmMonths);
}

/* ---------- pharmacies ---------- */
function bindPharmacies(body, pharmacies) {
  const listEl = $('#ph-list', body);
  const target = $('#ph-target', body);

  function draw() {
    listEl.replaceChildren();
    pharmacies.forEach(p => {
      const row = document.createElement('div');
      row.className = 'list-row' + (p.active ? '' : ' off');
      const check = document.createElement('input');
      check.type = 'checkbox'; check.value = p.id; check.className = 'ph-check';
      check.setAttribute('aria-label', `Select ${p.name} for merging`);
      const name = document.createElement('span');
      name.className = 'nm'; name.textContent = p.name;
      row.append(check, name);
      const bits = [];
      if (p.clinical) bits.push(`${p.clinical} clinical`);
      if (p.nearmiss) bits.push(`${p.nearmiss} near miss`);
      if (bits.length) row.append(hintSpan(bits.join(' · ')));
      row.append(button('Rename', 'btn small ghost', () => startRename(row, p)));
      row.append(button(p.active ? 'Hide' : 'Show', 'btn small', async () => {
        try {
          await adminJson(`/api/pharmacies/${p.id}`, { method: 'PATCH', body: JSON.stringify({ active: !p.active }) });
          await openSettings();
        } catch (e) { toast(e.message, true); }
      }));
      listEl.append(row);
    });
    if (!pharmacies.length) listEl.append(hintDiv('No pharmacies yet.'));
  }

  function startRename(row, p) {
    const input = document.createElement('input');
    input.type = 'text'; input.maxLength = 120; input.value = p.name; input.setAttribute('aria-label', 'New name');
    const save = button('Save', 'btn small primary', async () => {
      const val = input.value.trim();
      if (!val || val === p.name) return draw();
      try {
        const r = await adminJson(`/api/pharmacies/${p.id}`, { method: 'PATCH', body: JSON.stringify({ name: val }) });
        toast(r.changed ? `Renamed. ${r.changed} clinical records updated.` : 'Pharmacy renamed.');
        await openSettings();
      } catch (e) { toast(e.message, true); }
    });
    const cancel = button('Cancel', 'btn small', draw);
    row.replaceChildren(input, save, cancel);
    input.focus(); input.select();
    input.addEventListener('keydown', e => { if (e.key === 'Enter') save.click(); if (e.key === 'Escape') draw(); });
  }

  $('#ph-add', body).onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await adminJson('/api/pharmacies', { method: 'POST', body: JSON.stringify({ name: $('#ph-name', body).value }) });
      toast(r.existing ? 'That pharmacy is already on the list.' : 'Pharmacy added.');
      await openSettings();
    } catch (err) { toast(err.message, true); }
  };

  $('#ph-merge', body).onclick = async () => {
    const checked = $$('.ph-check:checked', listEl).map(x => +x.value);
    const tid = +target.value;
    const sources = checked.filter(id => id !== tid);
    if (!target.value || !sources.length) return toast('Tick at least one other pharmacy to merge into the target.', true);
    const targetName = target.options[target.selectedIndex].textContent;
    const names = sources.map(id => {
      const p = pharmacies.find(x => x.id === id);
      return p ? p.name : `#${id}`;
    });
    if (!confirm(`Merge ${names.join(', ')} into "${targetName}"? All their clinical and near-miss records will move.`)) return;
    try {
      const r = await adminJson('/api/pharmacies/merge', {
        method: 'POST', body: JSON.stringify({ target_id: tid, source_ids: sources }),
      });
      toast(`Merged ${r.merged} pharmac${r.merged === 1 ? 'y' : 'ies'}. Moved ${r.nearmiss_records} near-miss and ${r.clinical_records} clinical records.`);
      await openSettings();
    } catch (e) { toast(e.message, true); }
  };
  draw();
}

/* ---------- drugs ---------- */
let drugQ = '';
function bindDrugs(body, initial) {
  let all = initial;
  const info = $('#drug-info', body), listEl = $('#drug-list', body), result = $('#drug-result', body);

  function drawList() {
    const toks = drugQ.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = all.filter(d => toks.every(t => d[1].toLowerCase().includes(t)));
    const active = all.filter(d => d[2]).length;
    info.textContent = `${active.toLocaleString()} in the dropdown, ${(all.length - active).toLocaleString()} hidden.${toks.length ? ` ${hits.length} match.` : ''}`;
    listEl.replaceChildren();
    hits.slice(0, 100).forEach(d => listEl.append(drugRow(d)));
    if (hits.length > 100) listEl.append(hintDiv(`${hits.length - 100} more. Search to narrow the list.`));
    if (!hits.length) listEl.append(hintDiv('No drugs match.'));
  }

  function drugRow(d) {
    const row = document.createElement('div');
    row.className = 'list-row' + (d[2] ? '' : ' off');
    const name = document.createElement('span');
    name.className = 'nm'; name.textContent = d[1];
    row.append(name);
    if (d[3]) row.append(hintSpan(`${d[3]} near-miss record${d[3] > 1 ? 's' : ''}`));
    row.append(button('Rename', 'btn small ghost', () => startRename(row, d)));
    row.append(button(d[2] ? 'Hide' : 'Show', 'btn small', async () => {
      try {
        await adminJson(`/api/nearmiss/admin/drugs/${d[0]}`, { method: 'PATCH', body: JSON.stringify({ active: !d[2] }) });
        all = await adminJson('/api/nearmiss/admin/drugs');
        drawList();
      } catch (e) { toast(e.message, true); }
    }));
    return row;
  }

  function startRename(row, d) {
    const input = document.createElement('input');
    input.type = 'text'; input.maxLength = 200; input.value = d[1]; input.setAttribute('aria-label', 'New name');
    const save = button('Save', 'btn small primary', async () => {
      const val = input.value.trim();
      if (!val || val === d[1]) return drawList();
      try {
        await adminJson(`/api/nearmiss/admin/drugs/${d[0]}`, { method: 'PATCH', body: JSON.stringify({ name: val }) });
        all = await adminJson('/api/nearmiss/admin/drugs');
        drawList();
      } catch (e) { toast(e.message, true); }
    });
    const cancel = button('Cancel', 'btn small', drawList);
    row.replaceChildren(input, save, cancel);
    input.focus(); input.select();
    input.addEventListener('keydown', e => { if (e.key === 'Enter') save.click(); if (e.key === 'Escape') drawList(); });
  }

  async function add(names, clear) {
    try {
      const r = await adminJson('/api/nearmiss/admin/drugs', { method: 'POST', body: JSON.stringify({ names }) });
      const bits = [];
      if (r.added) bits.push(`${r.added} added`);
      if (r.restored) bits.push(`${r.restored} restored`);
      if (r.skipped.length) bits.push(`${r.skipped.length} already on the list`);
      result.textContent = bits.join(', ') + '.';
      if (r.added || r.restored) {
        clear();
        all = await adminJson('/api/nearmiss/admin/drugs');
        drawList();
      }
    } catch (e) { toast(e.message, true); }
  }

  $('#drug-add', body).onsubmit = e => {
    e.preventDefault();
    add([$('#drug-one', body).value], () => { $('#drug-one', body).value = ''; });
  };
  $('#drug-add-all', body).onclick = () => add($('#drug-many', body).value, () => { $('#drug-many', body).value = ''; });
  $('#drug-q', body).oninput = e => { drugQ = e.target.value; drawList(); };
  drawList();
}

/* ---------- backup ---------- */
function bindBackup(body) {
  $('#backup-download', body).onclick = async () => {
    const res = await adminFetch('/api/admin/backup');
    if (!res.ok) return toast(await errorText(res), true);
    downloadBlob(await res.blob(), `rx-backup-${todayISO()}.json`);
  };
  $('#backup-file', body).onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed.tables) throw new Error('not a backup');
      if (!confirm('Restore this backup? It replaces all current records, pharmacies and drugs.')) return;
      const r = await adminJson('/api/admin/restore', { method: 'POST', body: JSON.stringify({ tables: parsed.tables }) });
      const total = Object.values(r.restored).reduce((a, b) => a + b, 0);
      toast(`Restored ${total.toLocaleString()} rows.`);
      await openSettings();
    } catch (err) {
      toast(err.message === 'not a backup' ? 'That file is not an Rx backup.' : err.message, true);
    }
  };
}

/* ---------- bulk delete ---------- */
function bindBulk(body, pharmacies, clinicalMonths, nearmissMonths) {
  const type = $('#bulk-type', body), month = $('#bulk-month', body), ph = $('#bulk-ph', body);
  const found = $('#bulk-found', body), confirmBox = $('#bulk-confirm', body);
  const word = $('#bulk-word', body), del = $('#bulk-delete', body);

  function drawMonths() {
    const rows = type.value === 'clinical'
      ? clinicalMonths.map(m => ({ value: m.value, label: `${monthLabel(m.value)} (${m.count})` }))
      : nearmissMonths.map(m => ({ value: m, label: monthLabel(m) }));
    month.innerHTML = '<option value="all">All months</option>' +
      rows.map(m => `<option value="${m.value}">${esc(m.label)}</option>`).join('');
  }
  function drawPharmacies() {
    ph.innerHTML = '<option value="">All pharmacies</option>' +
      pharmacies.map(p => `<option value="${type.value === 'clinical' ? esc(p.name) : p.id}">${esc(p.name)}</option>`).join('');
  }
  type.onchange = () => { drawMonths(); drawPharmacies(); confirmBox.hidden = true; word.value = ''; del.disabled = true; };
  drawMonths(); drawPharmacies();

  const payload = dry => {
    const out = { month: month.value, dry_run: dry };
    if (type.value === 'clinical') out.pharmacy = ph.value;
    else out.pharmacy_id = ph.value ? +ph.value : null;
    return out;
  };
  const endpoint = () => type.value === 'clinical'
    ? '/api/clinical/admin/delete-matching' : '/api/nearmiss/admin/delete-matching';

  $('#bulk-find', body).onclick = async () => {
    try {
      const r = await adminJson(endpoint(), { method: 'POST', body: JSON.stringify(payload(true)) });
      const label = type.value === 'clinical' ? 'clinical intervention' : 'near-miss';
      found.textContent = r.count ? `${r.count} ${label} record${r.count === 1 ? '' : 's'} match. This cannot be undone.` : `No ${label} records match.`;
      confirmBox.hidden = !r.count;
      word.value = ''; del.disabled = true;
    } catch (e) { toast(e.message, true); }
  };
  word.oninput = () => { del.disabled = word.value.trim() !== 'DELETE'; };
  del.onclick = async () => {
    try {
      const r = await adminJson(endpoint(), { method: 'POST', body: JSON.stringify(payload(false)) });
      toast(`Deleted ${r.count} records.`);
      await openSettings();
    } catch (e) { toast(e.message, true); }
  };
}

/* ---------- dialog shell events ---------- */
function bindDialogs() {
  const dlg = $('#admin-dialog');
  dlg.addEventListener('click', e => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    if (e.target.closest('#adm-lock')) { lock(); dlg.close(); toast('Admin locked.'); }
  });
  dlg.addEventListener('close', refreshBtn);
  $('#btn-settings').addEventListener('click', openSettings);
}

/* ---------- stats ---------- */
async function loadCounts() {
  const [c, n] = await Promise.allSettled([
    fetch('/api/clinical/interventions', { cache: 'no-store' }).then(r => r.ok ? r.json() : []),
    fetch('/api/nearmiss/records?limit=1', { cache: 'no-store' }).then(r => r.ok ? r.json() : { total: 0 }),
  ]);
  const cc = c.status === 'fulfilled' && Array.isArray(c.value) ? c.value.length : null;
  const nn = n.status === 'fulfilled' && n.value ? n.value.total : null;
  $('[data-count="clinical"]').textContent = cc == null ? '—' : cc.toLocaleString();
  $('[data-count="nearmiss"]').textContent = nn == null ? '—' : nn.toLocaleString();
}

bindDialogs();
refreshBtn();
loadCounts();
})();
