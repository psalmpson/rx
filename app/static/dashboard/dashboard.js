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

/* ---------- settings dialog shell ---------- */
let admTab = 'clinical';

async function openSettings() {
  if (!(await ensure())) return;
  const dlg = $('#admin-dialog');
  try { await renderPanel(dlg); } catch (err) { console.error(err); return toast('Could not load settings.', true); }
  if (!dlg.open) dlg.showModal();
  refreshBtn();
}

async function renderPanel(dlg) {
  const status = await fetch('/api/admin/status').then(r => r.json());
  dlg.innerHTML = `
    <div class="d-head">
      <div><h2 id="adm-title">Settings</h2><p>One admin PIN controls both workspaces. Editing a record never needs the PIN.</p></div>
      <button type="button" class="icon-btn" data-close aria-label="Close">×</button>
    </div>
    <div class="adm-tabs" role="tablist">
      <button type="button" data-atab="clinical" class="${admTab === 'clinical' ? 'on' : ''}">Clinical interventions</button>
      <button type="button" data-atab="nearmiss" class="${admTab === 'nearmiss' ? 'on' : ''}">Near miss error</button>
    </div>
    <div class="d-body" id="adm-body"></div>
    <div class="d-actions">
      <button type="button" class="btn ghost" id="adm-lock">Lock admin</button>
      <span class="spacer"></span>
      <button type="button" class="btn primary" data-close>Done</button>
    </div>`;
  $$('[data-atab]', dlg).forEach(b => b.onclick = () => {
    admTab = b.dataset.atab;
    $$('[data-atab]', dlg).forEach(x => x.classList.toggle('on', x.dataset.atab === admTab));
    renderBody(dlg, status);
  });
  await renderBody(dlg, status);
}

async function renderBody(dlg, status) {
  const body = $('#adm-body', dlg);
  body.innerHTML = '<p class="hint">Loading…</p>';
  if (admTab === 'clinical') await renderClinical(body, status);
  else await renderNearMiss(body);
}

/* ================================================================ clinical */
async function renderClinical(body, status) {
  const rep = await fetch('/api/clinical/report?month=all', { cache: 'no-store' }).then(r => r.json());
  const months = rep.options.months, names = rep.options.pharmacies;
  body.innerHTML = `
    ${status.default_pin ? '<div class="banner">The admin PIN is still the default. Change <code>ADMIN_PIN</code> in the compose file and restart the container.</div>' : ''}
    <section class="adm-card">
      <h3>Back up and restore clinical records</h3>
      <p>Download every intervention record as a file, or add records from a backup. Records already present are skipped.</p>
      <div class="adm-row">
        <button type="button" class="btn ghost" id="ci-backup">Download backup</button>
        <label class="btn ghost">Restore from backup<input type="file" id="ci-file" accept="application/json,.json" hidden></label>
      </div>
    </section>
    <section class="adm-card">
      <h3>Rename a clinical pharmacy</h3>
      <p>Fixes typos and merges spelling variants across all intervention records.</p>
      <div class="grid2">
        <div class="field"><label for="ci-from">Current name</label>
          <select id="ci-from">${names.map(p => `<option>${esc(p.name)}</option>`).join('') || '<option value="">No pharmacies yet</option>'}</select></div>
        <div class="field"><label for="ci-to">New name</label><input id="ci-to" type="text" autocomplete="off"></div>
      </div>
      <div class="adm-row"><button type="button" class="btn ghost" id="ci-rename">Rename</button></div>
    </section>
    <section class="adm-card danger">
      <h3>Delete clinical records in bulk</h3>
      <p>Permanently removes every intervention record that matches the month and pharmacy below.</p>
      <div class="grid2">
        <div class="field"><label for="ci-month">Month</label>
          <select id="ci-month"><option value="all">All months</option>${months.map(m => `<option value="${m.value}">${esc(monthLabel(m.value))} (${m.count})</option>`).join('')}</select></div>
        <div class="field"><label for="ci-ph">Pharmacy</label>
          <select id="ci-ph"><option value="">All pharmacies</option>${names.map(p => `<option>${esc(p.name)}</option>`).join('')}</select></div>
      </div>
      <div class="adm-row"><button type="button" class="btn ghost" id="ci-find">Find matching records</button></div>
      <div id="ci-confirm" hidden>
        <p id="ci-found"></p>
        <div class="field"><label for="ci-type">Type DELETE to confirm</label><input id="ci-type" type="text" autocomplete="off"></div>
        <div class="adm-row"><button type="button" class="btn danger" id="ci-delete" disabled>Delete these records</button></div>
      </div>
    </section>`;
  bindClinical(body);
}

function bindClinical(body) {
  const sel = () => ({ month: $('#ci-month', body).value, pharmacy: $('#ci-ph', body).value });
  $('#ci-backup', body).onclick = async () => {
    const res = await adminFetch('/api/clinical/admin/backup');
    if (!res.ok) return toast(await errorText(res), true);
    downloadBlob(await res.blob(), `clinical-interventions-backup-${todayISO()}.json`);
  };
  $('#ci-rename', body).onclick = async () => {
    const old = $('#ci-from', body).value, neu = $('#ci-to', body).value.trim();
    if (!old || !neu) return toast('Choose a pharmacy and enter the new name.', true);
    if (!confirm(`Rename "${old}" to "${neu}" on every intervention record?`)) return;
    try {
      const r = await adminJson('/api/clinical/admin/rename-pharmacy', { method: 'POST', body: JSON.stringify({ old, new: neu }) });
      toast(`Renamed on ${r.changed} records.`);
      await openSettings();
    } catch (e) { toast(e.message, true); }
  };
  $('#ci-find', body).onclick = async () => {
    try {
      const r = await adminJson('/api/clinical/admin/delete-matching', { method: 'POST', body: JSON.stringify({ ...sel(), dry_run: true }) });
      $('#ci-found', body).textContent = r.count ? `${r.count} ${r.count === 1 ? 'record matches' : 'records match'}. This cannot be undone.` : 'No records match.';
      $('#ci-confirm', body).hidden = !r.count;
      $('#ci-type', body).value = ''; $('#ci-delete', body).disabled = true;
    } catch (e) { toast(e.message, true); }
  };
  $('#ci-type', body).oninput = e => { $('#ci-delete', body).disabled = e.target.value.trim() !== 'DELETE'; };
  $('#ci-delete', body).onclick = async () => {
    try {
      const r = await adminJson('/api/clinical/admin/delete-matching', { method: 'POST', body: JSON.stringify({ ...sel(), dry_run: false }) });
      toast(`Deleted ${r.count} records.`);
      await openSettings();
    } catch (e) { toast(e.message, true); }
  };
  $('#ci-file', body).onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const records = Array.isArray(parsed) ? parsed : parsed.records;
      if (!Array.isArray(records)) throw new Error('not a backup');
      if (!confirm(`Restore from this backup (${records.length} records)? Records already here are skipped.`)) return;
      const r = await adminJson('/api/clinical/admin/restore', { method: 'POST', body: JSON.stringify({ records }) });
      toast(`Restored ${r.added} records, skipped ${r.skipped}.`);
      await openSettings();
    } catch (e) { toast(e.message === 'not a backup' ? 'That file is not a valid backup.' : e.message, true); }
  };
}

/* ================================================================ near miss */
let nmTab = 'drugs', nmDrugQ = '';

async function renderNearMiss(body) {
  body.innerHTML = `
    <div class="subtabs">
      <button type="button" data-nmtab="drugs" class="${nmTab === 'drugs' ? 'on' : ''}">Drugs</button>
      <button type="button" data-nmtab="pharmacies" class="${nmTab === 'pharmacies' ? 'on' : ''}">Pharmacies</button>
    </div>
    <div id="nm-body"></div>`;
  $$('[data-nmtab]', body).forEach(b => b.onclick = () => {
    nmTab = b.dataset.nmtab;
    $$('[data-nmtab]', body).forEach(x => x.classList.toggle('on', x.dataset.nmtab === nmTab));
    drawNearMiss();
  });
  await drawNearMiss();
}

async function drawNearMiss() {
  const body = $('#nm-body');
  if (!body) return;
  body.innerHTML = '<p class="hint">Loading…</p>';
  if (nmTab === 'drugs') await renderDrugs(body);
  else await renderPharmacies(body);
}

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

const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const monthLabel = v => {
  if (!v || v === 'all') return 'All months';
  const [y, m] = v.split('-');
  return new Date(+y, +m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

/* ---------- near miss: drugs ---------- */
async function renderDrugs(body) {
  let all = await adminJson('/api/nearmiss/admin/drugs');
  body.innerHTML = `
    <section class="adm-card">
      <h3>Add a drug</h3>
      <p>Use the same style as the list: name, form, strength, (brand)/pack size.</p>
      <form id="nm-add-one" class="adm-row">
        <input id="nm-one" type="text" maxlength="200" placeholder="e.g. METFORMIN TAB 500MG (BRAND)/100PK" aria-label="Drug name" style="flex:1;min-width:14rem">
        <button class="btn primary" type="submit">Add</button>
      </form>
      <details><summary style="cursor:pointer;font-weight:600">Add several at once</summary>
        <div style="margin-top:.6rem"><textarea id="nm-many" placeholder="One drug per line" aria-label="Drugs, one per line"></textarea>
        <div class="adm-row" style="margin-top:.5rem"><button type="button" class="btn ghost" id="nm-add-all">Add all</button></div></div>
      </details>
      <div id="nm-add-result" class="hint"></div>
    </section>
    <section class="adm-card">
      <h3>Drug list</h3>
      <p>Hidden drugs leave the near-miss dropdown but stay on old records. Drugs used in records can be hidden, not deleted.</p>
      <input id="nm-q" type="search" placeholder="Search the drug list…" aria-label="Search drugs" value="${esc(nmDrugQ)}">
      <div id="nm-info" class="hint"></div>
      <div id="nm-list" class="scroll-list"></div>
    </section>`;

  const info = $('#nm-info', body), listEl = $('#nm-list', body), result = $('#nm-add-result', body);

  function drawList() {
    const toks = nmDrugQ.toLowerCase().split(/\s+/).filter(Boolean);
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
    if (d[3]) row.append(hintSpan(`${d[3]} record${d[3] > 1 ? 's' : ''}`));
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

  $('#nm-add-one', body).onsubmit = e => {
    e.preventDefault();
    add([$('#nm-one', body).value], () => { $('#nm-one', body).value = ''; });
  };
  $('#nm-add-all', body).onclick = () => add($('#nm-many', body).value, () => { $('#nm-many', body).value = ''; });
  $('#nm-q', body).oninput = e => { nmDrugQ = e.target.value; drawList(); };
  drawList();
}

/* ---------- near miss: pharmacies ---------- */
async function renderPharmacies(body) {
  let all = await adminJson('/api/nearmiss/admin/pharmacies');
  body.innerHTML = `
    <section class="adm-card">
      <h3>Add a pharmacy</h3>
      <p>Pharmacies appear in the near-miss form and report filters.</p>
      <form id="nm-add-ph" class="adm-row">
        <input id="nm-ph" type="text" maxlength="120" placeholder="Pharmacy name" aria-label="Pharmacy name" style="flex:1;min-width:14rem">
        <button class="btn primary" type="submit">Add</button>
      </form>
    </section>
    <section class="adm-card">
      <h3>Pharmacies</h3>
      <p>Hidden pharmacies leave the dropdown but stay on old records.</p>
      <div id="nm-ph-list" class="scroll-list"></div>
    </section>`;

  const listEl = $('#nm-ph-list', body);

  function drawList() {
    listEl.replaceChildren();
    all.forEach(p => {
      const row = document.createElement('div');
      row.className = 'list-row' + (p.active ? '' : ' off');
      const name = document.createElement('span');
      name.className = 'nm'; name.textContent = p.name;
      row.append(name);
      if (p.uses) row.append(hintSpan(`${p.uses} record${p.uses > 1 ? 's' : ''}`));
      row.append(button('Rename', 'btn small ghost', () => startRename(row, p)));
      row.append(button(p.active ? 'Hide' : 'Show', 'btn small', async () => {
        try {
          await adminJson(`/api/nearmiss/admin/pharmacies/${p.id}`, { method: 'PATCH', body: JSON.stringify({ active: !p.active }) });
          all = await adminJson('/api/nearmiss/admin/pharmacies');
          drawList();
        } catch (e) { toast(e.message, true); }
      }));
      listEl.append(row);
    });
  }

  function startRename(row, p) {
    const input = document.createElement('input');
    input.type = 'text'; input.maxLength = 120; input.value = p.name; input.setAttribute('aria-label', 'New name');
    const save = button('Save', 'btn small primary', async () => {
      const val = input.value.trim();
      if (!val || val === p.name) return drawList();
      try {
        await adminJson(`/api/nearmiss/admin/pharmacies/${p.id}`, { method: 'PATCH', body: JSON.stringify({ name: val }) });
        all = await adminJson('/api/nearmiss/admin/pharmacies');
        drawList();
      } catch (e) { toast(e.message, true); }
    });
    const cancel = button('Cancel', 'btn small', drawList);
    row.replaceChildren(input, save, cancel);
    input.focus(); input.select();
    input.addEventListener('keydown', e => { if (e.key === 'Enter') save.click(); if (e.key === 'Escape') drawList(); });
  }

  $('#nm-add-ph', body).onsubmit = async e => {
    e.preventDefault();
    try {
      await adminJson('/api/nearmiss/admin/pharmacies', { method: 'POST', body: JSON.stringify({ name: $('#nm-ph', body).value }) });
      $('#nm-ph', body).value = '';
      all = await adminJson('/api/nearmiss/admin/pharmacies');
      drawList();
      toast('Pharmacy added.');
    } catch (err) { toast(err.message, true); }
  };
  drawList();
}

function hintDiv(text) {
  const d = document.createElement('div');
  d.className = 'hint'; d.style.padding = '.6rem 0'; d.textContent = text;
  return d;
}
function hintSpan(text) {
  const s = document.createElement('span');
  s.className = 'hint'; s.textContent = text;
  return s;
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
