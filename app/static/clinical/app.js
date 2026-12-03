(() => {
'use strict';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseDMY = s => {
  const m = String(s || '').trim().match(/^(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{4})$/);
  if (!m) return '';
  const d = +m[1], mo = +m[2], y = +m[3], dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
const dateText = iso => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

const REQUIRED = ['date', 'pharmacy', 'initials', 'drug_name', 'pharmacist', 'team_leader', 'signed_date'];
const REQUIRED_CHECKS = {
  recommend: 'recommendation',
  result: 'result of recommendation',
  outcome: 'expected outcome',
};
const REQUIRED_SECTIONS = new Set(Object.keys(REQUIRED_CHECKS));
const CHECK_SECTIONS = ['problem', 'action', 'recommend', 'result', 'outcome'];
const sectionTitle = id => SCHEMA.sections.find(s => s.id === id).title;

/* ---------- state ---------- */
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const remembered = () => {
  try {
    const v = JSON.parse(localStorage.getItem('ci-defaults') || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
};
const remember = (fields = {}, checks = {}) => {
  const outcome = {};
  Object.entries(checks).forEach(([k, v]) => { if (k.startsWith('out_') && v) outcome[k] = v; });
  try {
    localStorage.setItem('ci-defaults', JSON.stringify({
      pharmacy: fields.pharmacy || '',
      pharmacist: fields.pharmacist || '',
      team_leader: fields.team_leader || '',
      ward: fields.ward || '',
      hours: fields.hours || '',
      outcome,
    }));
  } catch { /* private mode or storage full */ }
};
const blank = () => {
  const { outcome = {}, ...fields } = remembered();
  const checks = {};
  Object.entries(outcome || {}).forEach(([k, v]) => { if (k.startsWith('out_') && v) checks[k] = v; });
  return { fields: { date: today(), signed_date: today(), ...fields }, checks };
};

let state = blank();
let editingId = null;
let records = [];
const pads = {};

/* ---------- form rendering ---------- */
function dateFieldHTML(k, id, req) {
  return `<div class="date-control">
    <input id="${id}" data-field="${k}" data-date-text="${k}" type="text" maxlength="10" placeholder="dd/mm/yyyy" autocomplete="off"${req ? ' aria-required="true"' : ''}>
    <button type="button" class="date-pick" data-date-pick="${k}" aria-label="Choose date" tabindex="-1">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>
    </button>
    <input type="date" data-date-native="${k}" tabindex="-1" aria-hidden="true" class="date-native">
  </div>`;
}

function fieldHTML(f) {
  const id = 'f_' + f.k;
  const ph = f.ph ? ` placeholder="${esc(f.ph)}"` : '';
  let ctl;
  if (f.type === 'textarea') ctl = `<textarea id="${id}" data-field="${f.k}" rows="${f.rows || 3}"${ph}></textarea>`;
  else if (f.pharmacy) ctl = `<select id="${id}" data-field="${f.k}"><option value="__new__">＋ Add new pharmacy…</option><option value="">Select pharmacy…</option></select>`;
  else if (f.type === 'select') ctl = `<select id="${id}" data-field="${f.k}"><option value="">Select</option>${f.options.map(o => `<option>${esc(o)}</option>`).join('')}</select>`;
  else if (f.type === 'date') ctl = dateFieldHTML(f.k, id, f.req);
  else if (f.combo === 'drug') ctl = `<div class="combo" data-combo="drug"><input id="${id}" class="combo-input" data-field="${f.k}" type="text" role="combobox" aria-expanded="false" aria-autocomplete="list"${ph} autocomplete="off" spellcheck="false"><div class="combo-list" role="listbox"></div></div>`;
  else ctl = `<input id="${id}" data-field="${f.k}" type="${f.type || 'text'}"${f.suggest ? ` list="dl-${f.suggest}"` : ''}${f.step ? ` step="${f.step}"` : ''}${f.min ? ` min="${f.min}"` : ''}${f.type === 'number' ? ' inputmode="decimal"' : ''}${ph} autocomplete="off">`;
  return `<div class="field${f.wide ? ' wide' : ''}" data-wrap="${f.k}"><label for="${id}">${esc(f.label)}${f.req ? '<span class="req" aria-hidden="true"> *</span>' : ''}</label>${ctl}${f.suggest ? `<div class="chips" data-chips="${f.suggest}"></div>` : ''}${f.hint ? `<small class="hint">${esc(f.hint)}</small>` : ''}</div>`;
}

function optHTML(key, label, ph) {
  return `<div class="opt" data-opt="${key}">
    <label class="opt-row"><input type="checkbox" data-check="${key}"><span class="box" aria-hidden="true"></span><span>${esc(label)}</span></label>
    <div class="opt-note"><div><input type="text" data-note="${key}" placeholder="${esc(ph || 'Details (optional)')}" aria-label="Details for ${esc(label)}" autocomplete="off"></div></div>
  </div>`;
}

function checksHTML(sec) {
  const c = CHECKS[sec];
  return `<div class="groups${c.cols ? ' cols' : ''}">` + c.groups.map(g => `
    <div class="group">
      ${g.title ? `<h3><span>${esc(g.title)}${sec === 'action' && g.title === 'Prescriber or health care professional' ? '<span class="req" aria-hidden="true"> *</span>' : ''}</span><b class="n" data-gcount></b></h3>` : ''}
      ${g.items.map(([id, label, ph]) => optHTML(c.prefix + id, label, ph)).join('')}
    </div>`).join('') + '</div>';
}

function signoffHTML() {
  const person = (nameKey, label, sigKey) => `
    <div class="signer">
      ${fieldHTML({ k: nameKey, label, req: true })}
      <div class="sig">
        <div class="sig-bar"><span>Signature</span><button type="button" class="link" data-sigclear="${sigKey}">Clear</button></div>
        <canvas data-sig="${sigKey}" width="640" height="200" aria-label="${esc(label)} signature"></canvas>
        <span class="sig-hint">Sign here</span>
      </div>
    </div>`;
  return `<div class="signers">${person('pharmacist', 'Intervention conducted by', 'sig_pharmacist')}${person('team_leader', 'Team leader or chief pharmacist', 'sig_leader')}</div>
          <div class="grid narrow top-gap">${fieldHTML({ k: 'signed_date', label: 'Date signed', type: 'date', req: true })}</div>`;
}

function sectionBody(id) {
  switch (id) {
    case 'patient':   return `<div class="grid">${FIELDS.patient.map(fieldHTML).join('')}</div>`;
    case 'drug':      return `<div class="grid two">${FIELDS.drug.map(fieldHTML).join('')}</div>`;
    case 'action':    return checksHTML('action') + `<div class="grid top-gap">${fieldHTML(FIELDS.specifics)}</div>`;
    case 'outcome':   return `<div class="grid narrow">${fieldHTML(FIELDS.hours)}</div>` + checksHTML('outcome');
    case 'signoff':   return signoffHTML();
    default:          return checksHTML(id);
  }
}

function buildForm() {
  $('#form-sections').innerHTML = SCHEMA.sections.map(s => `
    <section class="panel" id="sec-${s.id}" data-sec="${s.id}">
      <header class="panel-head">
        <div><h2>${esc(s.title)}${REQUIRED_SECTIONS.has(s.id) ? '<span class="req" aria-hidden="true"> *</span>' : ''}</h2>${s.hint ? `<p>${esc(s.hint)}</p>` : ''}</div>
        <span class="pill" data-count="${s.id}" hidden></span>
      </header>
      ${sectionBody(s.id)}
    </section>`).join('');

  $('#secnav').innerHTML = SCHEMA.sections.map(s =>
    `<a href="#/new" data-nav="${s.id}"><span>${esc(s.short)}</span><b class="n" data-ncount="${s.id}"></b></a>`).join('');

  $$('canvas[data-sig]').forEach(initPad);
  $$('input[data-field="drug_name"]').forEach(attachDrugCombo);
}

function updateCounts() {
  $$('.group').forEach(g => {
    const n = $$('input[data-check]:checked', g).length, b = $('[data-gcount]', g);
    if (b) b.textContent = n ? n : '';
  });
  CHECK_SECTIONS.forEach(id => {
    const n = $$('input[data-check]:checked', $('#sec-' + id)).length;
    const pill = $(`[data-count="${id}"]`), nav = $(`[data-ncount="${id}"]`);
    pill.hidden = !n; pill.textContent = n + ' selected';
    nav.textContent = n ? n : '';
  });
}

function fillForm() {
  $$('.panel.invalid,.group.invalid,.field.invalid').forEach(el => el.classList.remove('invalid'));
  $$('[data-field]').forEach(el => {
    const v = state.fields[el.dataset.field] ?? '';
    el.value = el.dataset.dateText ? dateText(v) : v;
  });
  $$('[data-date-native]').forEach(el => { el.value = state.fields[el.dataset.dateNative] || ''; });
  $$('input[data-check]').forEach(el => {
    const c = state.checks[el.dataset.check];
    el.checked = !!c;
    el.closest('.opt').classList.toggle('on', !!c);
    $(`[data-note="${el.dataset.check}"]`).value = c ? c.note || '' : '';
  });
  Object.keys(pads).forEach(k => pads[k].load(state.fields[k]));
  updateCounts();
  renderPharmacyOptions();
}

function setEditUI() {
  $('#edit-banner').hidden = editingId == null;
  $('#edit-text').textContent = editingId != null ? `Editing record #${editingId}` : '';
  $('#btn-save').textContent = editingId != null ? 'Save changes' : 'Save intervention';
}

/* ---------- signature pads ---------- */
function initPad(canvas) {
  const key = canvas.dataset.sig, ctx = canvas.getContext('2d'), box = canvas.closest('.sig');
  ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = '#17231F';
  let drawing = false, last = null;
  const pos = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; };
  canvas.addEventListener('pointerdown', e => {
    drawing = true; canvas.setPointerCapture(e.pointerId); last = pos(e);
    ctx.beginPath(); ctx.arc(last.x, last.y, 1.8, 0, Math.PI * 2); ctx.fill(); e.preventDefault();
  });
  canvas.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pos(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p;
  });
  const end = () => { if (!drawing) return; drawing = false; state.fields[key] = canvas.toDataURL('image/png'); box.classList.add('signed'); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  pads[key] = {
    clear() { ctx.clearRect(0, 0, canvas.width, canvas.height); delete state.fields[key]; box.classList.remove('signed'); },
    load(url) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      box.classList.toggle('signed', !!url);
      if (url) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0); img.src = url; }
    },
  };
}

/* ---------- searchable drug dropdown ---------- */
let drugNames = [];
async function loadDrugs() {
  try {
    const res = await fetch('/api/clinical/drugs', { cache: 'no-store' });
    if (res.ok) drugNames = (await res.json()).map(d => d[1]);
  } catch { /* suggestions are optional */ }
}

function attachDrugCombo(input) {
  const wrap = input.closest('.combo');
  if (!wrap) return;
  const list = wrap.querySelector('.combo-list');
  let active = 0, shown = [], hits = [];

  function search() {
    const toks = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    hits = drugNames.filter(n => toks.every(t => n.toLowerCase().includes(t)));
    hits.sort((a, b) => (a.toLowerCase().startsWith(toks[0]) ? 0 : 1) - (b.toLowerCase().startsWith(toks[0]) ? 0 : 1));
    shown = hits.slice(0, 60);
    active = 0;
    render();
  }
  function render() {
    const items = shown.map((n, i) =>
      `<div class="combo-item${i === active ? ' active' : ''}" role="option" data-name="${esc(n)}">${esc(n)}</div>`).join('');
    const more = hits.length > shown.length
      ? `<div class="combo-more">${hits.length - shown.length} more. Keep typing to narrow the list.</div>`
      : (!hits.length ? '<div class="combo-empty">No drug matches that search. You can still type the name.</div>' : '');
    list.innerHTML = items + more;
    const on = list.querySelector('.combo-item.active');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function open() { search(); wrap.classList.add('open'); input.setAttribute('aria-expanded', 'true'); }
  function close() { wrap.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); }
  function choose(name) {
    input.value = name;
    state.fields.drug_name = name;
    input.closest('.field').classList.remove('invalid');
    close();
  }
  input.addEventListener('focus', open);
  input.addEventListener('input', open);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!wrap.classList.contains('open')) return open();
      if (!shown.length) return;
      active = (active + 1) % shown.length; render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown.length) return;
      active = (active - 1 + shown.length) % shown.length; render();
    } else if (e.key === 'Enter' && wrap.classList.contains('open') && shown[active]) {
      e.preventDefault(); choose(shown[active]);
    } else if (e.key === 'Escape') close();
  });
  list.addEventListener('mousedown', e => e.preventDefault());
  list.addEventListener('click', e => {
    const item = e.target.closest('.combo-item');
    if (item) choose(item.dataset.name);
  });
}

/* ---------- form events ---------- */
function bindForm() {
  const root = $('#form-sections');
  root.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.dateText) {
      const iso = parseDMY(t.value);
      state.fields[t.dataset.dateText] = iso || '';
      const native = $(`[data-date-native="${t.dataset.dateText}"]`, root);
      if (native) native.value = iso || '';
      t.closest('.field').classList.remove('invalid');
      t.closest('.panel')?.classList.remove('invalid');
      return;
    }
    if (t.dataset.field) {
      if (t.dataset.field === 'pharmacy' && t.value === '__new__') return;
      state.fields[t.dataset.field] = t.value;
      t.closest('.field').classList.remove('invalid');
      t.closest('.panel')?.classList.remove('invalid');
    }
    else if (t.dataset.note && state.checks[t.dataset.note]) state.checks[t.dataset.note].note = t.value;
  });
  root.addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset.dateNative) {
      const k = t.dataset.dateNative;
      state.fields[k] = t.value || '';
      const text = $(`[data-date-text="${k}"]`, root);
      if (text) { text.value = dateText(t.value); text.closest('.field').classList.remove('invalid'); }
      return;
    }
    if (t.dataset.field === 'pharmacy') {
      const previous = state.fields.pharmacy || '';
      if (t.value === '__new__') {
        const name = (prompt('Name of the new pharmacy') || '').trim();
        if (!name) { t.value = previous; return; }
        try {
          const res = await fetch('/api/pharmacies', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.detail || 'Could not add the pharmacy.');
          if (!pharmacyNames.some(n => n.toLowerCase() === data.name.toLowerCase())) pharmacyNames.push(data.name);
          pharmacyNames.sort((a, b) => a.localeCompare(b));
          state.fields.pharmacy = data.name;
          renderPharmacyOptions();
          const sel = $('[data-field="pharmacy"]');
          if (sel) { sel.value = data.name; sel.closest('.field').classList.remove('invalid'); }
          toast(data.existing ? 'Pharmacy already on the list.' : 'Pharmacy added.');
        } catch (err) {
          t.value = previous;
          toast(err.message || 'Could not add the pharmacy.', 'error');
        }
      } else {
        state.fields.pharmacy = t.value;
      }
      return;
    }
    if (!t.dataset.check) return;
    const k = t.dataset.check;
    if (t.checked) state.checks[k] = { on: true, note: $(`[data-note="${k}"]`).value };
    else delete state.checks[k];
    t.closest('.opt').classList.toggle('on', t.checked);
    t.closest('.panel')?.classList.remove('invalid');
    t.closest('.group')?.classList.remove('invalid');
    updateCounts();
  });
  root.addEventListener('focusout', e => {
    const t = e.target;
    if (!t.dataset.dateText) return;
    const iso = parseDMY(t.value);
    if (iso) t.value = dateText(iso);
  });
  root.addEventListener('click', e => {
    const pick = e.target.closest('[data-date-pick]');
    if (pick) {
      const native = $(`[data-date-native="${pick.dataset.datePick}"]`, root);
      if (native) {
        native.value = state.fields[pick.dataset.datePick] || '';
        if (native.showPicker) native.showPicker(); else native.focus();
      }
      return;
    }
    const b = e.target.closest('[data-sigclear]');
    if (b) pads[b.dataset.sigclear].clear();
    const chip = e.target.closest('[data-fill]');
    if (chip) {
      const k = chip.dataset.fill, el = $(`[data-field="${k}"]`);
      state.fields[k] = chip.dataset.value; el.value = chip.dataset.value;
      el.closest('.field').classList.remove('invalid'); renderPharmacyOptions();
    }
  });

  $('#secnav').addEventListener('click', e => {
    const a = e.target.closest('[data-nav]');
    if (!a) return;
    e.preventDefault();
    $('#sec-' + a.dataset.nav).scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const spy = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      $$('#secnav a').forEach(a => a.classList.toggle('on', a.dataset.nav === en.target.dataset.sec));
      const on = $('#secnav a.on'); if (on && window.innerWidth <= 820) on.scrollIntoView({ inline: 'center', block: 'nearest' });
    });
  }, { rootMargin: '-25% 0px -65% 0px' });
  $$('.panel').forEach(p => spy.observe(p));

  $('#btn-save').addEventListener('click', save);
  $('#btn-clear').addEventListener('click', () => {
    if (confirm('Clear everything you entered on this form?')) { state = blank(); fillForm(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });
  $('#edit-cancel').addEventListener('click', () => {
    editingId = null; state = blank(); fillForm(); setEditUI(); location.hash = '#/records';
  });
}

async function save() {
  const missing = REQUIRED.filter(k => !String(state.fields[k] || '').trim());
  const missingChecks = Object.keys(REQUIRED_CHECKS).filter(sec =>
    !$$('input[data-check]:checked', $('#sec-' + sec)).length);
  const prescriberBox = $('[data-check="act_prescriber"]');
  const pharmacyBox = $('[data-check="act_pharmacy"]');
  const actionGroup = prescriberBox?.closest('.group');
  const actionMissing = !!actionGroup && !(prescriberBox.checked || pharmacyBox.checked);

  $$('.panel.invalid,.group.invalid,.field.invalid').forEach(el => el.classList.remove('invalid'));
  if (missing.length || missingChecks.length || actionMissing) {
    missing.forEach(k => $(`[data-wrap="${k}"]`).classList.add('invalid'));
    missingChecks.forEach(sec => $('#sec-' + sec).classList.add('invalid'));
    if (actionMissing) actionGroup.classList.add('invalid');
    const first = missing.length ? $(`[data-wrap="${missing[0]}"]`)
      : actionMissing ? actionGroup
        : $('#sec-' + missingChecks[0]);
    first?.scrollIntoView({ behavior: 'smooth', block: 'center' });

    const bits = [];
    if (missing.length) bits.push('complete the highlighted fields');
    if (actionMissing) bits.push('tick Prescriber contacted or Pharmacy contacted');
    if (missingChecks.length) bits.push('select at least one ' + missingChecks.map(s => REQUIRED_CHECKS[s]).join(', '));
    toast('Before saving, ' + bits.join('; ') + '.', 'error');
    return;
  }
  const btn = $('#btn-save'); btn.disabled = true;
  try {
    const res = await fetch(editingId != null ? `/api/clinical/interventions/${editingId}` : '/api/clinical/interventions', {
      method: editingId != null ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: state }),
    });
    if (!res.ok) throw new Error(await res.text());
    remember(state.fields, state.checks);
    loadPharmacies();
    if (editingId != null) {
      editingId = null; state = blank(); fillForm(); setEditUI();
      location.hash = '#/records';
      toast('Changes saved.');
    } else {
      state = blank(); fillForm(); window.scrollTo({ top: 0, behavior: 'smooth' });
      toast('Intervention saved.', 'ok', { label: 'View records', fn: () => { location.hash = '#/records'; } });
    }
  } catch (err) {
    console.error(err);
    toast('Could not save. Check the server connection and try again.', 'error');
  } finally { btn.disabled = false; }
}

/* ---------- toast ---------- */
let toastTimer;
function toast(msg, kind = 'ok', action) {
  const t = $('#toast');
  t.className = 'show ' + kind;
  t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button type="button">${esc(action.label)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { t.className = ''; action.fn(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, action ? 6000 : 3500);
}

/* ---------- records ---------- */
const fmtDate = s => {
  if (!s) return '';
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s);
};
const fmtDateTime = v => {
  const d = new Date(v);
  if (isNaN(d)) return String(v || '');
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function selected(sec, checks) {
  const c = CHECKS[sec], out = [];
  c.groups.forEach(g => {
    const items = g.items.filter(([id]) => checks[c.prefix + id]).map(([id, label]) => ({ label, note: checks[c.prefix + id].note }));
    if (items.length) out.push({ title: g.title, items });
  });
  return out;
}

function resultStatus(checks) {
  const has = k => !!checks['res_' + k];
  if (has('acc_prescriber') || has('acc_team') || has('acc_patient')) return { cls: 'ok', label: 'Accepted' };
  if (has('not_accepted')) return { cls: 'bad', label: 'Not accepted' };
  if (has('unknown')) return { cls: 'mid', label: 'Unknown' };
  if (has('other')) return { cls: 'mid', label: 'Other' };
  return { cls: 'none', label: 'Not recorded' };
}

function filtered() {
  const q = $('#q').value.trim().toLowerCase(), ph = $('#f-pharmacy').value;
  const from = parseDMY($('#f-from').value), to = parseDMY($('#f-to').value);
  return records.filter(r => {
    const f = r.data.fields;
    if (ph && f.pharmacy !== ph) return false;
    if (from && (f.date || '') < from) return false;
    if (to && (f.date || '') > to) return false;
    if (q) {
      const hay = [f.initials, f.mrn, f.drug_name, f.disease, f.pharmacist, f.ward, f.pharmacy].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderRecords() {
  const sel = $('#f-pharmacy'), cur = sel.value;
  const names = [...new Set(records.map(r => r.data.fields.pharmacy).filter(Boolean))].sort();
  sel.innerHTML = '<option value="">All</option>' + names.map(n => `<option>${esc(n)}</option>`).join('');
  sel.value = names.includes(cur) ? cur : '';

  const list = filtered();
  const hours = list.reduce((a, r) => a + (parseFloat(r.data.fields.hours) || 0), 0);
  const withResult = list.filter(r => resultStatus(r.data.checks).cls !== 'none');
  const accepted = withResult.filter(r => resultStatus(r.data.checks).cls === 'ok').length;
  $('#stats').innerHTML = `
    <div><strong>${list.length}</strong><span>${list.length === 1 ? 'intervention' : 'interventions'}</span></div>
    <div><strong>${+hours.toFixed(2)}</strong><span>hours spent</span></div>
    <div><strong>${withResult.length ? Math.round(accepted / withResult.length * 100) + '%' : '\u2013'}</strong><span>accepted, of those with a result</span></div>`;

  if (!list.length) {
    $('#rec-list').innerHTML = records.length
      ? '<div class="empty"><p>No records match these filters.</p></div>'
      : '<div class="empty"><p>No interventions recorded yet.</p><a class="btn primary" href="#/new">Record the first one</a></div>';
    return;
  }
  $('#rec-list').innerHTML = list.map(r => {
    const f = r.data.fields, st = resultStatus(r.data.checks);
    const probs = selected('problem', r.data.checks).map(g => g.title);
    return `<button type="button" class="rec" data-id="${r.id}">
      <span class="rec-date">${esc(fmtDate(f.date))}</span>
      <span class="rec-pt"><strong>${esc(f.initials)}</strong><small>${esc(f.mrn || 'No MRN')}</small></span>
      <span class="rec-drug"><strong>${esc(f.drug_name)}</strong><small>${esc(f.disease || '')}</small></span>
      <span class="rec-tags">${probs.map(p => `<i class="tag">${esc(p)}</i>`).join('')}</span>
      <span class="status ${st.cls}">${st.label}</span>
    </button>`;
  }).join('');
}

async function loadRecords() {
  try {
    const res = await fetch('/api/clinical/interventions', { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    records = await res.json();
    renderRecords();
  } catch (err) {
    console.error(err);
    $('#rec-list').innerHTML = '<div class="empty"><p>Could not load records. Check the server connection and refresh.</p></div>';
  }
}

/* ---------- detail dialog ---------- */
function detailHTML(r) {
  const f = r.data.fields, c = r.data.checks;
  const kv = (label, v) => v ? `<div><dt>${esc(label)}</dt><dd>${esc(v)}</dd></div>` : '';
  const meta = [fmtDate(f.date), f.pharmacy, f.ward && 'Ward ' + f.ward].filter(Boolean).join(', ');
  const blocks = CHECK_SECTIONS.map(sec => {
    const groups = selected(sec, c);
    if (!groups.length) return '';
    return `<section class="d-sec"><h3>${esc(sectionTitle(sec))}</h3>${groups.map(g => `
      ${g.title ? `<h4>${esc(g.title)}</h4>` : ''}
      <ul>${g.items.map(i => `<li>${esc(i.label)}${i.note ? `<span class="d-note">${esc(i.note)}</span>` : ''}</li>`).join('')}</ul>`).join('')}
      ${sec === 'action' && f.specifics ? `<h4>Intervention specifics</h4><p class="d-text">${esc(f.specifics)}</p>` : ''}
      ${sec === 'outcome' && f.hours ? `<h4>Time spent</h4><p>${esc(f.hours)} hours</p>` : ''}
    </section>`;
  }).join('');
  const sigs = [['pharmacist', 'sig_pharmacist', 'Intervention conducted by'], ['team_leader', 'sig_leader', 'Team leader or chief pharmacist']]
    .filter(([n, s]) => f[n] || f[s])
    .map(([n, s, l]) => `<div class="d-sig"><span>${esc(l)}</span><strong>${esc(f[n] || '')}</strong>${f[s] ? `<img src="${esc(f[s])}" alt="Signature">` : ''}</div>`).join('');

  return `
    <div class="d-head">
      <div><h2 id="detail-title">${esc(f.drug_name)} <small>for ${esc(f.initials)}</small></h2><p>${esc(meta)}</p></div>
      <button type="button" class="icon-btn" data-close aria-label="Close">\u00d7</button>
    </div>
    <div class="d-body">
      <dl class="d-grid">${kv('MRN', f.mrn)}${kv('Age', f.age)}${kv('Gender', f.gender)}${kv('Weight', f.weight)}${kv('Height', f.height)}${kv('Condition', f.disease)}</dl>
      ${f.labs ? `<section class="d-sec"><h3>Lab readings and notes</h3><p class="d-text">${esc(f.labs)}</p></section>` : ''}
      ${blocks}
      ${sigs ? `<section class="d-sec"><h3>Sign-off${f.signed_date ? ', ' + esc(fmtDate(f.signed_date)) : ''}</h3><div class="d-sigs">${sigs}</div></section>` : ''}
      <p class="d-foot">Record #${r.id}. Created ${esc(fmtDateTime(r.created_at))}${r.updated_at !== r.created_at ? `, edited ${esc(fmtDateTime(r.updated_at))}` : ''}.</p>
    </div>
    <div class="d-actions">
      <button type="button" class="btn danger-ghost" data-del="${r.id}" title="Needs the admin PIN">Delete (admin)</button>
      <span class="spacer"></span>
      <a class="btn ghost" href="/api/clinical/interventions/${r.id}/xlsx" download>Download Excel</a>
      <a class="btn ghost" href="/api/clinical/interventions/${r.id}/pdf" download>Download PDF</a>
      <button type="button" class="btn ghost" data-print="${r.id}">Print / PDF</button>
      <button type="button" class="btn primary" data-edit="${r.id}">Edit</button>
    </div>`;
}

function openDetail(id) {
  const r = records.find(x => x.id === id); if (!r) return;
  const dlg = $('#detail'); dlg.innerHTML = detailHTML(r);
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}

function bindRecords() {
  ['q', 'f-pharmacy', 'f-from', 'f-to'].forEach(id => $('#' + id).addEventListener('input', renderRecords));
  $('#rec-list').addEventListener('click', e => {
    const b = e.target.closest('.rec'); if (b) openDetail(+b.dataset.id);
  });
  const dlg = $('#detail');
  dlg.addEventListener('click', async e => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    const pr = e.target.closest('[data-print]');
    if (pr) {
      window.open(`/api/clinical/interventions/${pr.dataset.print}/pdf?inline=1`, '_blank', 'noopener');
      return;
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) {
      const r = records.find(x => x.id === +ed.dataset.edit);
      state = JSON.parse(JSON.stringify(r.data)); state.checks ||= {}; editingId = r.id;
      dlg.close(); setEditUI(); fillForm(); location.hash = '#/new'; window.scrollTo(0, 0);
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await window.CIAdmin.ensure())) return;          // deleting needs the admin PIN
      if (!confirm('Delete this intervention record? This cannot be undone.')) return;
      const res = await window.CIAdmin.fetch('/api/clinical/interventions/' + del.dataset.del, { method: 'DELETE' });
      if (res.ok) { dlg.close(); toast('Record deleted.'); loadRecords(); loadPharmacies(); }
      else toast(res.status === 403 || res.status === 429 ? 'Wrong or missing admin PIN.' : 'Could not delete the record.', 'error');
    }
  });
  $('#btn-export').addEventListener('click', () => exportCSV(filtered()));
}

/* ---------- CSV export ---------- */
function exportCSV(list) {
  const flat = (sec, r) => selected(sec, r.data.checks).flatMap(g => g.items.map(i => (g.title ? g.title + ': ' : '') + i.label + (i.note ? ` (${i.note})` : ''))).join('; ');
  const cols = [
    ['ID', r => r.id], ['Date', r => fmtDate(r.data.fields.date)], ['Pharmacy', r => r.data.fields.pharmacy], ['Ward', r => r.data.fields.ward],
    ['Pharmacy MRN', r => r.data.fields.mrn], ['Patient initials', r => r.data.fields.initials], ['Age', r => r.data.fields.age],
    ['Gender', r => r.data.fields.gender], ['Weight', r => r.data.fields.weight], ['Height', r => r.data.fields.height],
    ['Lab readings and notes', r => r.data.fields.labs], ['Drug', r => r.data.fields.drug_name], ['Condition', r => r.data.fields.disease],
    ['Drug-related problem', r => flat('problem', r)], ['What was done', r => flat('action', r)],
    ['Intervention specifics', r => r.data.fields.specifics], ['Recommendations', r => flat('recommend', r)],
    ['Result', r => flat('result', r)], ['Hours', r => r.data.fields.hours], ['Expected outcome', r => flat('outcome', r)],
    ['Pharmacist', r => r.data.fields.pharmacist], ['Team leader', r => r.data.fields.team_leader], ['Date signed', r => fmtDate(r.data.fields.signed_date)],
    ['Created', r => fmtDateTime(r.created_at)],
  ];
  const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const csv = '\ufeff' + [cols.map(c => q(c[0])).join(','), ...list.map(r => cols.map(c => q(c[1](r))).join(','))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `clinical-interventions-${today()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
}

/* ---------- routing ---------- */
function route() {
  const h = location.hash;
  const view = h.startsWith('#/records') ? 'records' : h.startsWith('#/report') ? 'report' : 'new';
  $('#view-new').hidden = view !== 'new';
  $('#view-records').hidden = view !== 'records';
  $('#view-report').hidden = view !== 'report';
  document.body.classList.toggle('print-report', view === 'report');
  $$('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === view));
  if (view === 'records') loadRecords();
  if (view === 'new') loadPharmacies();
  if (window.CI && window.CI.onShow) window.CI.onShow(view);
  window.scrollTo(0, 0);
}

/* ---------- shared pharmacy dropdown ---------- */
let pharmacyNames = [];
async function loadPharmacies() {
  try {
    const res = await fetch('/api/pharmacies', { cache: 'no-store' });
    if (res.ok) pharmacyNames = (await res.json()).map(p => p.name);
  } catch { /* the dropdown still lets you type a new name through Add new */ }
  renderPharmacyOptions();
}
function renderPharmacyOptions() {
  const sel = $('[data-field="pharmacy"]');
  if (!sel) return;
  const current = String(state.fields.pharmacy || '');
  const names = pharmacyNames.slice();
  if (current && !names.some(n => n.toLowerCase() === current.toLowerCase())) names.push(current);
  sel.innerHTML = '<option value="__new__">＋ Add new pharmacy…</option><option value="">Select pharmacy…</option>' +
    names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  sel.value = current;
}

const monthLabel = v => {
  if (!v || v === 'all') return 'All months';
  const [y, m] = v.split('-');
  return new Date(+y, +m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};
window.CI = { $, $$, esc, toast, today, fmtDate, monthLabel, loadPharmacies, reloadRecords: () => loadRecords(), onShow: null };

buildForm(); bindForm(); bindRecords(); fillForm(); setEditUI(); loadPharmacies(); loadDrugs();
window.addEventListener('hashchange', route);
route();
})();
