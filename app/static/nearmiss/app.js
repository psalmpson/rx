(() => {
'use strict';

/* ------------------------------------------------------------ helpers */
const view = document.getElementById('view');
const S = { cfg: null, drugs: [], carry: null };
const PIN_KEY = 'nm_pin';
const getPin = () => sessionStorage.getItem(PIN_KEY) || '';

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (k) => {
    if (k === null || k === undefined || k === false) return;
    if (Array.isArray(k)) k.forEach(add);
    else el.append(k.nodeType ? k : document.createTextNode(String(k)));
  };
  kids.forEach(add);
  return el;
}

async function api(path, { method = 'GET', body, admin = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (admin) headers['X-Admin-Pin'] = getPin();
  let res;
  try {
    res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* not json */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Something went wrong (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}

let toastTimer;
function toast(msg, bad = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.background = bad ? 'var(--danger)' : '';
  t.style.color = bad ? '#fff' : '';
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), bad ? 5000 : 2600);
}

function modal({ title, body, ok = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const dlg = h('dialog', null,
      h('form', { method: 'dialog', class: 'stack' },
        h('h2', null, title), body,
        h('div', { class: 'actions', style: 'justify-content:flex-end;margin-top:16px' },
          h('button', { type: 'button', class: 'btn', onclick: (e) => e.target.closest('dialog').close('cancel') }, 'Cancel'),
          h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), value: 'ok' }, ok))));
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'ok'); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDate = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
};
const parseDMY = (s) => {
  const m = String(s || '').trim().match(/^(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{4})$/);
  if (!m) return '';
  const d = +m[1], mo = +m[2], y = +m[3], dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
  return `${y}-${pad(mo)}-${pad(d)}`;
};
function dateControl(value, onChange) {
  const text = h('input', { type: 'text', id: 'f-date', maxlength: '10', placeholder: 'dd/mm/yyyy', autocomplete: 'off', value: fmtDate(value) });
  const pick = h('button', { type: 'button', class: 'date-pick', 'aria-label': 'Choose date', tabindex: '-1' },
    h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      h('rect', { x: '3', y: '5', width: '18', height: '16', rx: '2' }), h('path', { d: 'M8 3v4M16 3v4M3 10h18' })));
  const native = h('input', { type: 'date', tabindex: '-1', 'aria-hidden': 'true', class: 'date-native', value: value || '' });
  text.addEventListener('input', () => {
    const iso = parseDMY(text.value) || '';
    onChange(iso);
    native.value = iso;
  });
  text.addEventListener('blur', () => { const iso = parseDMY(text.value); if (iso) text.value = fmtDate(iso); });
  native.addEventListener('change', () => { onChange(native.value); text.value = fmtDate(native.value); });
  pick.addEventListener('click', () => {
    native.value = parseDMY(text.value) || '';
    if (native.showPicker) native.showPicker(); else native.focus();
  });
  return h('div', { class: 'date-control' }, text, pick, native);
}
const monthLabel = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); };
const labelOf = (list, key, prop = 'label') => (list.find((x) => (x.key ?? x.code) === key) || {})[prop] || key;
function monthOptions(extra = []) {
  const set = new Set(extra), now = new Date();
  for (let i = 0; i < 24; i++) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); set.add(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); }
  return [...set].sort().reverse();
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const opt = (value, text, selected) => h('option', { value, selected }, text);

/* ------------------------------------------------------------ searchable drug picker */
function drugPicker(initial, onPick) {
  let picked = initial, active = 0, shown = [];
  const wrap = h('div', { class: 'combo' });
  const input = h('input', {
    type: 'text', class: 'combo-input', id: 'f-drug', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'Search by name, strength or brand…', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'drug-list', 'aria-autocomplete': 'list',
  });
  const list = h('div', { class: 'combo-list', id: 'drug-list', role: 'listbox' });
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function highlight(name, toks) {
    if (!toks.length) return name;
    const re = new RegExp(toks.map(esc).join('|'), 'gi'), out = [];
    let last = 0, m;
    while ((m = re.exec(name))) {
      if (m[0] === '') { re.lastIndex++; continue; }
      if (m.index > last) out.push(name.slice(last, m.index));
      out.push(h('mark', null, m[0]));
      last = m.index + m[0].length;
    }
    out.push(name.slice(last));
    return out;
  }

  function search() {
    const toks = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    let hits = S.drugs;
    if (toks.length) {
      hits = S.drugs.filter((d) => toks.every((t) => d.k.includes(t)));
      hits.sort((a, b) => (a.k.indexOf(toks[0]) === 0 ? 0 : 1) - (b.k.indexOf(toks[0]) === 0 ? 0 : 1));
    }
    shown = hits.slice(0, 60);
    active = 0;
    list.replaceChildren();
    if (!shown.length) list.append(h('div', { class: 'combo-empty' }, 'No drug matches that search. Check the spelling, or ask an administrator to add it.'));
    shown.forEach((d, i) => list.append(h('div', {
      class: 'combo-item' + (i === 0 ? ' active' : ''), role: 'option', id: `drug-opt-${i}`,
      onmousedown: (e) => e.preventDefault(), onclick: () => choose(d),
    }, highlight(d.name, toks))));
    if (hits.length > shown.length) list.append(h('div', { class: 'combo-more' }, `${hits.length - shown.length} more. Keep typing to narrow the list.`));
    else if (!toks.length) list.append(h('div', { class: 'combo-more' }, `${S.drugs.length.toLocaleString()} drugs. Type to search.`));
  }
  const setActive = (i) => {
    const items = list.querySelectorAll('.combo-item');
    if (!items.length) return;
    active = (i + items.length) % items.length;
    items.forEach((el, j) => el.classList.toggle('active', j === active));
    items[active].scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', `drug-opt-${active}`);
  };
  const open = () => { search(); wrap.classList.add('open'); input.setAttribute('aria-expanded', 'true'); };
  const close = () => { wrap.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); };

  function choose(d) {
    picked = { id: d.id, name: d.name };
    onPick(picked);
    draw();
    wrap.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function draw() {
    wrap.replaceChildren();
    if (picked) {
      wrap.append(h('div', { class: 'picked' }, h('span', null, picked.name),
        h('button', { type: 'button', class: 'btn small', onclick: () => { picked = null; onPick(null); draw(); input.focus(); open(); } }, 'Change')));
    } else {
      wrap.append(input, list);
    }
  }
  input.addEventListener('focus', open);
  input.addEventListener('input', open);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); wrap.classList.contains('open') ? setActive(active + 1) : open(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter') { if (wrap.classList.contains('open') && shown[active]) { e.preventDefault(); choose(shown[active]); } }
    else if (e.key === 'Escape') close();
  });
  draw();
  return wrap;
}

/* ------------------------------------------------------------ log / edit form */
function formView(rec) {
  const cfg = S.cfg, edit = !!rec;
  const carry = S.carry || {};
  const remembered = localStorage.getItem('nm_pharmacy');
  const f = rec ? {
    pharmacy_id: String(rec.pharmacy_id), date: rec.date, time_of_day: rec.time_of_day,
    staff_pharmacists: rec.staff_pharmacists, staff_technicians: rec.staff_technicians,
    staff_assistants: rec.staff_assistants, staff_interns: rec.staff_interns,
    personnel: new Set(rec.personnel), personnel_names: rec.personnel_names,
    reported_by_role: rec.reported_by_role, reported_by_name: rec.reported_by_name,
    drug: { id: rec.drug_id, name: rec.drug_name }, error_type: rec.error_type,
    causes: new Set(rec.causes), considerations: new Set(rec.considerations),
    actions: new Set(rec.actions), action_other: rec.action_other,
    adverse_discussed: rec.adverse_discussed, notes: rec.notes,
  } : {
    pharmacy_id: carry.pharmacy_id || (cfg.pharmacies.some((p) => String(p.id) === remembered) ? remembered : (cfg.pharmacies.length === 1 ? String(cfg.pharmacies[0].id) : '')),
    date: carry.date || todayISO(), time_of_day: '',
    staff_pharmacists: carry.staff_pharmacists || 0, staff_technicians: carry.staff_technicians || 0,
    staff_assistants: carry.staff_assistants || 0, staff_interns: carry.staff_interns || 0,
    personnel: new Set(), personnel_names: '', reported_by_role: '', reported_by_name: '',
    drug: null, error_type: '', causes: new Set(), considerations: new Set(),
    actions: new Set(), action_other: '', adverse_discussed: false, notes: '',
  };
  S.carry = null;

  const field = (key, label, content, { optional = false, hint = null, forId = null, group = false } = {}) =>
    h('div', { class: 'field', 'data-key': key },
      h(forId ? 'label' : 'div', { class: 'label', id: `l-${key}`, for: forId }, label, optional ? h('span', { class: 'opt' }, ' (optional)') : null),
      hint ? h('div', { class: 'hint', style: 'margin:-2px 0 8px' }, hint) : null,
      group ? h('div', { role: 'group', 'aria-labelledby': `l-${key}` }, content) : content,
      h('div', { class: 'field-error', role: 'alert' }));

  /* pharmacy + date + time */
  const pharmacies = [...cfg.pharmacies];
  if (rec && !pharmacies.some((p) => p.id === rec.pharmacy_id)) pharmacies.push({ id: rec.pharmacy_id, name: rec.pharmacy_name });
  const phSel = h('select', { id: 'f-pharmacy' });
  function drawPhOptions() {
    phSel.replaceChildren(
      opt('__new__', '＋ Add new pharmacy…', false),
      opt('', 'Select pharmacy…', !f.pharmacy_id),
      ...pharmacies.map((p) => opt(p.id, p.name, String(p.id) === f.pharmacy_id)),
    );
    phSel.value = f.pharmacy_id ? String(f.pharmacy_id) : '';
  }
  drawPhOptions();
  phSel.addEventListener('change', async (e) => {
    if (e.target.value === '__new__') {
      const previous = f.pharmacy_id;
      const name = (prompt('Name of the new pharmacy') || '').trim();
      if (!name) { e.target.value = previous ? String(previous) : ''; return; }
      try {
        const res = await fetch('/api/pharmacies', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Could not add the pharmacy.');
        if (!pharmacies.some((p) => p.id === data.id)) pharmacies.push({ id: data.id, name: data.name });
        pharmacies.sort((a, b) => a.name.localeCompare(b.name));
        cfg.pharmacies = pharmacies;
        f.pharmacy_id = String(data.id);
        drawPhOptions();
        if (!edit) localStorage.setItem('nm_pharmacy', f.pharmacy_id);
        toast(data.existing ? 'Pharmacy already on the list.' : 'Pharmacy added.');
      } catch (err) {
        e.target.value = previous ? String(previous) : '';
        toast(err.message || 'Could not add the pharmacy.', true);
      }
    } else {
      f.pharmacy_id = e.target.value;
      if (!edit) localStorage.setItem('nm_pharmacy', f.pharmacy_id);
    }
  });
  const dateIn = dateControl(f.date, (iso) => { f.date = iso; });
  const timeSeg = h('div', { class: 'seg' }, cfg.times.map((t) => h('label', null,
    h('input', { type: 'radio', name: 'time', value: t.code, checked: f.time_of_day === t.code, onchange: () => { f.time_of_day = t.code; } }),
    h('span', null, h('b', null, t.name), h('small', null, t.range)))));

  function stepper(s) {
    const out = h('output', null, String(f[s.key]));
    const set = (n) => { f[s.key] = Math.max(0, Math.min(99, n)); out.textContent = f[s.key]; };
    return h('div', { class: 'stepper' }, h('small', null, s.label), h('div', { class: 'row' },
      h('button', { type: 'button', 'aria-label': `Fewer ${s.label.toLowerCase()}`, onclick: () => set(f[s.key] - 1) }, '−'), out,
      h('button', { type: 'button', 'aria-label': `More ${s.label.toLowerCase()}`, onclick: () => set(f[s.key] + 1) }, '+')));
  }

  /* who */
  const multiChips = (options, set, after) => h('div', { class: 'chips' }, options.map((o) => h('label', { class: 'chip' },
    h('input', { type: 'checkbox', checked: set.has(o.key), onchange: (e) => { e.target.checked ? set.add(o.key) : set.delete(o.key); if (after) after(); } }),
    h('span', null, o.label))));
  const reportedChips = h('div', { class: 'chips' }, cfg.reportedBy.map((o) => h('label', { class: 'chip' },
    h('input', { type: 'radio', name: 'reported', checked: f.reported_by_role === o.key, onchange: () => { f.reported_by_role = o.key; } }),
    h('span', null, o.label))));

  /* what happened */
  const picker = drugPicker(f.drug, (d) => { f.drug = d; });
  const tiles = h('div', { class: 'tiles' }, cfg.errorTypes.map((t) => h('label', { class: 'tile' },
    h('input', { type: 'radio', name: 'etype', value: t.code, checked: f.error_type === t.code, onchange: () => { f.error_type = t.code; f.considerations.clear(); drawCauses(); drawReview(); } }),
    h('span', null, h('i', null, t.code), t.name))));

  const causeBox = h('div');
  function drawCauses() {
    const sugg = cfg.suggestedCauses[f.error_type] || [];
    const chip = (c) => h('label', { class: 'chip' },
      h('input', { type: 'checkbox', checked: f.causes.has(c.key), onchange: (e) => { e.target.checked ? f.causes.add(c.key) : f.causes.delete(c.key); } }),
      h('span', null, c.label));
    const first = cfg.causes.filter((c) => sugg.includes(c.key)).sort((a, b) => sugg.indexOf(a.key) - sugg.indexOf(b.key));
    const rest = cfg.causes.filter((c) => !sugg.includes(c.key));
    causeBox.replaceChildren(h('div', { class: 'chips' },
      first.length ? h('div', { class: 'group-label' }, 'Common for this type of error') : null, first.map(chip),
      first.length ? h('div', { class: 'group-label' }, 'Other causes') : null, rest.map(chip)));
  }
  const reviewBox = h('div');
  function drawReview() {
    const items = cfg.consider[f.error_type] || [];
    if (!items.length) { reviewBox.replaceChildren(h('div', { class: 'hint' }, 'Choose the type of error to see the review prompts.')); return; }
    reviewBox.replaceChildren(h('details', { class: 'review', open: f.considerations.size > 0 },
      h('summary', null, `Review prompts for this error (${items.length})`),
      h('ul', null, items.map((t) => h('li', null, h('label', null,
        h('input', { type: 'checkbox', checked: f.considerations.has(t), onchange: (e) => { e.target.checked ? f.considerations.add(t) : f.considerations.delete(t); } }),
        h('span', null, t)))))));
  }

  /* follow-up */
  const otherIn = h('input', { type: 'text', maxlength: 300, placeholder: 'Describe the other action taken', value: f.action_other, oninput: (e) => { f.action_other = e.target.value; } });
  const otherWrap = h('div', { style: 'margin-top:10px;' + (f.actions.has('other_action') ? '' : 'display:none') }, otherIn);
  const actionChips = multiChips(cfg.actions, f.actions, () => { otherWrap.style.display = f.actions.has('other_action') ? '' : 'none'; });

  const fields = {
    pharmacy: field('pharmacy', 'Pharmacy', phSel, { forId: 'f-pharmacy' }),
    date: field('date', 'Date of near miss', dateIn, { forId: 'f-date' }),
    time: field('time', 'Time of day', timeSeg, { group: true }),
    staffing: field('staffing', 'Staffing level', h('div', { class: 'steppers' }, cfg.staffing.map(stepper)), { optional: true, hint: 'How many staff were on duty at the time.', group: true }),
    personnel: field('personnel', 'Personnel involved', multiChips(cfg.personnel, f.personnel), { group: true }),
    personnelNames: field('personnelNames', 'Name(s) of personnel involved', h('input', { type: 'text', maxlength: 200, value: f.personnel_names, oninput: (e) => { f.personnel_names = e.target.value; } }), { optional: true }),
    reported: field('reported', 'Reported by', reportedChips, { group: true }),
    reportedName: field('reportedName', 'Name of person reporting', h('input', { type: 'text', maxlength: 120, value: f.reported_by_name, oninput: (e) => { f.reported_by_name = e.target.value; } }), { optional: true }),
    drug: field('drug', 'Name and brand of drug', picker, { forId: 'f-drug' }),
    type: field('type', 'Type of error', tiles, { group: true }),
    causes: field('causes', 'Possible causes', causeBox, { hint: 'Select everything that applies.', group: true }),
    consider: field('consider', 'Things to consider', reviewBox, { optional: true }),
    notes: field('notes', 'What happened', h('textarea', { maxlength: 2000, placeholder: 'Anything that helps the team learn from this', oninput: (e) => { f.notes = e.target.value; } }, f.notes), { optional: true }),
    actions: field('actions', 'Action taken', h('div', null, actionChips, otherWrap), { group: true }),
    adverse: h('div', { class: 'field' }, h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: f.adverse_discussed, onchange: (e) => { f.adverse_discussed = e.target.checked; } }),
      h('span', null, 'Potential adverse event discussion completed'))),
  };
  drawCauses(); drawReview();

  const msg = h('span', { class: 'msg', role: 'alert' });
  const saveBtn = h('button', { type: 'submit', class: 'btn primary' }, edit ? 'Save changes' : 'Save near miss');
  const second = edit
    ? h('a', { class: 'btn', href: '#/records' }, 'Cancel')
    : h('button', { type: 'button', class: 'btn', onclick: () => { S.carry = { pharmacy_id: f.pharmacy_id }; route(); } }, 'Clear form');

  const formEl = h('form', { novalidate: true, class: 'narrow stack' },
    h('div', { class: 'page-head' }, h('div', null,
      h('h1', null, edit ? `Edit near miss No. ${rec.id}` : 'New near miss'),
      h('p', null, edit ? 'Update the details and save.' : 'Takes about a minute. Fields marked optional can be skipped.'))),
    h('section', { class: 'card' }, h('h2', null, 'When and where'), fields.pharmacy, h('div', { class: 'grid2' }, fields.date), fields.time, fields.staffing),
    h('section', { class: 'card' }, h('h2', null, 'Who was involved'), fields.personnel, fields.personnelNames, fields.reported, fields.reportedName),
    h('section', { class: 'card' }, h('h2', null, 'What happened'), fields.drug, fields.type, fields.causes, fields.consider, fields.notes),
    h('section', { class: 'card' }, h('h2', null, 'Follow-up'), fields.actions, fields.adverse),
    h('div', { class: 'savebar' }, msg, second, saveBtn));

  const clearInvalid = (e) => { const fl = e.target.closest('.field'); if (fl) fl.classList.remove('invalid'); if (!formEl.querySelector('.invalid')) msg.textContent = ''; };
  formEl.addEventListener('input', clearInvalid);
  formEl.addEventListener('change', clearInvalid);

  function validate() {
    const bad = [];
    if (!f.pharmacy_id) bad.push(['pharmacy', 'Choose the pharmacy.']);
    if (!f.date) bad.push(['date', 'Enter the date of the near miss.']);
    if (!f.time_of_day) bad.push(['time', 'Choose the time of day.']);
    if (!f.personnel.size) bad.push(['personnel', 'Select who was involved.']);
    if (!f.reported_by_role) bad.push(['reported', 'Choose who reported it.']);
    if (!f.drug) bad.push(['drug', 'Search for the drug and pick it from the list.']);
    if (!f.error_type) bad.push(['type', 'Choose the type of error.']);
    if (!f.causes.size) bad.push(['causes', 'Select at least one possible cause.']);
    if (!f.actions.size) bad.push(['actions', 'Select the action taken.']);
    return bad;
  }

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    Object.values(fields).forEach((el) => el.classList.remove('invalid'));
    const bad = validate();
    if (bad.length) {
      bad.forEach(([k, m]) => { fields[k].classList.add('invalid'); fields[k].querySelector('.field-error').textContent = m; });
      msg.textContent = `Please complete ${bad.length === 1 ? 'the highlighted field' : 'the highlighted fields'}.`;
      fields[bad[0][0]].scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    msg.textContent = '';
    const payload = {
      pharmacy_id: f.pharmacy_id, date: f.date, time_of_day: f.time_of_day,
      staff_pharmacists: f.staff_pharmacists, staff_technicians: f.staff_technicians, staff_assistants: f.staff_assistants, staff_interns: f.staff_interns,
      personnel: [...f.personnel], personnel_names: f.personnel_names, reported_by_role: f.reported_by_role, reported_by_name: f.reported_by_name,
      drug_id: f.drug.id, error_type: f.error_type, causes: [...f.causes], considerations: [...f.considerations],
      actions: [...f.actions], action_other: f.action_other, adverse_discussed: f.adverse_discussed, notes: f.notes,
    };
    saveBtn.disabled = true;
    try {
      if (edit) {
        await api(`/api/nearmiss/records/${rec.id}`, { method: 'PUT', body: payload });
        toast('Changes saved');
        location.hash = '#/records';
      } else {
        const r = await api('/api/nearmiss/records', { method: 'POST', body: payload });
        S.carry = { pharmacy_id: f.pharmacy_id, date: f.date, staff_pharmacists: f.staff_pharmacists, staff_technicians: f.staff_technicians, staff_assistants: f.staff_assistants, staff_interns: f.staff_interns };
        toast(`Near miss logged (No. ${r.id})`);
        route();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      msg.textContent = err.message;
      saveBtn.disabled = false;
    }
  });
  return formEl;
}

/* ------------------------------------------------------------ records */
const RF = { pharmacy: '', month: '', type: '', q: '' };

async function recordsView() {
  const cfg = S.cfg;
  let items = [], total = 0;
  const months = await api('/api/nearmiss/months');

  const sel = (key, options) => h('select', { 'aria-label': key, onchange: (e) => { RF[key] = e.target.value; load(true); } }, options);
  const filters = h('div', { class: 'filters no-print' },
    h('div', { class: 'field grow' }, h('label', null, 'Search'),
      h('input', { type: 'search', placeholder: 'Drug, names, notes…', value: RF.q, oninput: debounce((e) => { RF.q = e.target.value.trim(); load(true); }, 250) })),
    h('div', { class: 'field' }, h('label', null, 'Pharmacy'), sel('pharmacy', [opt('', 'All', !RF.pharmacy), cfg.pharmacies.map((p) => opt(p.id, p.name, String(p.id) === RF.pharmacy))])),
    h('div', { class: 'field' }, h('label', null, 'Month'), sel('month', [opt('', 'All months', !RF.month), months.map((m) => opt(m, monthLabel(m), m === RF.month))])),
    h('div', { class: 'field' }, h('label', null, 'Error'), sel('type', [opt('', 'All types', !RF.type), cfg.errorTypes.map((t) => opt(t.code, `${t.code} – ${t.name}`, t.code === RF.type))])));

  const stats = h('div', { class: 'stats' });
  const list = h('div', { class: 'rec-list' });
  const emptyBox = h('div');
  const count = h('div', { class: 'hint' });
  const more = h('button', { class: 'btn', onclick: () => load(false) }, 'Load more');
  const dlg = h('dialog', { class: 'detail-dialog' });

  function detail(r) {
    const t = cfg.times.find((x) => x.code === r.time_of_day) || { name: r.time_of_day, range: '' };
    const type = cfg.errorTypes.find((x) => x.code === r.error_type) || { code: r.error_type, name: r.error_type };
    const staff = cfg.staffing.filter((s) => r[s.key]).map((s) => `${r[s.key]} ${s.label.toLowerCase()}`).join(', ') || 'Not recorded';
    const acts = r.actions.map((a) => (a === 'other_action' && r.action_other) ? `Others: ${r.action_other}` : labelOf(cfg.actions, a));
    const facts = [
      ['Pharmacy', r.pharmacy_name],
      ['Date', fmtDate(r.date)],
      ['Time of day', `${t.name}${t.range ? ` (${t.range})` : ''}`],
      ['Staff on duty', staff],
      ['Personnel involved', r.personnel.map((p) => labelOf(cfg.personnel, p)).join(', ') + (r.personnel_names ? ` (${r.personnel_names})` : '')],
      ['Reported by', labelOf(cfg.reportedBy, r.reported_by_role) + (r.reported_by_name ? ` (${r.reported_by_name})` : '')],
    ];
    const dsec = (title, rows) => h('section', { class: 'd-sec' }, h('h3', null, title),
      h('dl', { class: 'd-grid' }, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v || '—')])));
    return h('div', null,
      h('div', { class: 'd-head' },
        h('div', null, h('h2', { id: 'detail-title' }, r.drug_name, h('small', null, ` · near miss No. ${r.id}`)),
          h('p', null, `${fmtDate(r.date)} · ${r.pharmacy_name}`)),
        h('button', { type: 'button', class: 'icon-btn', 'data-close': true, 'aria-label': 'Close' }, '×')),
      h('div', { class: 'd-body' },
        dsec('Summary', facts),
        dsec('What happened', [
          ['Drug involved', r.drug_name],
          ['Type of error', `${type.code} – ${type.name}`],
          ['Possible causes', r.causes.map((c) => labelOf(cfg.causes, c)).join('; ')],
          ['Things to consider', r.considerations.join('; ')],
          ['What happened', r.notes],
        ]),
        dsec('Follow-up', [
          ['Action taken', acts.join('; ')],
          ['Adverse event discussion', r.adverse_discussed ? 'Completed' : 'Not marked'],
        ]),
        h('p', { class: 'd-foot' }, `Record #${r.id}.`)),
      h('div', { class: 'd-actions' },
        h('button', { type: 'button', class: 'btn danger-ghost', onclick: () => remove(r) }, 'Delete (admin)'),
        h('span', { class: 'spacer' }),
        h('a', { class: 'btn ghost', href: `#/edit/${r.id}`, onclick: () => dlg.close() }, 'Edit')));
  }

  function openDetail(r) {
    dlg.replaceChildren(detail(r));
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
  }
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  });

  async function remove(r) {
    const pinIn = h('input', { type: 'password', placeholder: 'Administrator PIN', autocomplete: 'off', value: getPin() });
    const ok = await modal({ title: `Delete near miss No. ${r.id}?`, danger: true, ok: 'Delete',
      body: h('div', null, h('p', null, 'This permanently removes the record. Enter the administrator PIN to continue.'), pinIn) });
    if (!ok) return;
    sessionStorage.setItem(PIN_KEY, pinIn.value);
    try {
      await api(`/api/nearmiss/records/${r.id}`, { method: 'DELETE', admin: true });
      toast('Record deleted');
      dlg.close();
      load(true);
    } catch (e) {
      if (e.status === 403) sessionStorage.removeItem(PIN_KEY);
      toast(e.message, true);
    }
  }

  function draw() {
    const drugs = new Set(items.map((r) => r.drug_id)).size;
    const discussed = items.filter((r) => r.adverse_discussed).length;
    stats.replaceChildren(
      h('div', null, h('strong', null, items.length), h('span', null, items.length === 1 ? 'near miss' : 'near misses')),
      h('div', null, h('strong', null, drugs), h('span', null, 'drugs involved')),
      h('div', null, h('strong', null, items.length ? Math.round(discussed / items.length * 100) + '%' : '–'), h('span', null, 'adverse event discussions completed')));
    list.replaceChildren(...items.map((r) => {
      const type = cfg.errorTypes.find((t) => t.code === r.error_type) || { code: r.error_type, name: r.error_type };
      return h('button', { type: 'button', class: 'rec', onclick: () => openDetail(r) },
        h('span', { class: 'rec-date' }, fmtDate(r.date)),
        h('span', { class: 'rec-pt' }, h('strong', null, r.drug_name), h('small', null, r.pharmacy_name)),
        h('span', { class: 'rec-drug' }, h('strong', null, type.name), h('small', null, labelOf(cfg.times, r.time_of_day, 'name'))),
        h('span', { class: 'rec-tags' }, r.causes.slice(0, 3).map((c) => h('i', { class: 'tag' }, labelOf(cfg.causes, c)))),
        h('span', { class: 'status mid' }, type.code));
    }));
    const filtered = RF.pharmacy || RF.month || RF.type || RF.q;
    list.style.display = items.length ? '' : 'none';
    emptyBox.replaceChildren(items.length ? '' : h('div', { class: 'card empty' },
      h('h2', null, filtered ? 'Nothing matches these filters' : 'No near misses logged yet'),
      h('p', null, filtered ? 'Try a different month, pharmacy or search.' : 'When someone logs one, it will appear here.'),
      filtered ? null : h('a', { class: 'btn primary', href: '#/new' }, 'New near miss')));
    count.textContent = items.length ? `Showing ${items.length} of ${total}` : '';
    more.style.display = items.length < total ? '' : 'none';
  }

  async function load(reset) {
    const p = new URLSearchParams({ limit: 200, offset: reset ? 0 : items.length });
    Object.entries(RF).forEach(([k, v]) => v && p.set(k, v));
    try {
      const d = await api('/api/nearmiss/records?' + p);
      items = reset ? d.items : items.concat(d.items);
      total = d.total;
      draw();
    } catch (e) { toast(e.message, true); }
  }

  const root = h('div', null,
    h('div', { class: 'rec-top' }, h('h1', null, 'Records'),
      h('a', { class: 'btn primary no-print', href: '#/new' }, 'New near miss')),
    stats, filters, list, emptyBox,
    h('div', { class: 'actions', style: 'align-items:center;justify-content:space-between;margin-top:14px' }, count, more), dlg);
  await load(true);
  return root;
}

/* ------------------------------------------------------------ monthly report */
const RP = { month: (() => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; })(), pharmacy: '' };

async function reportView() {
  const cfg = S.cfg;
  const dataMonths = await api('/api/nearmiss/months');
  const out = h('div', { class: 'report-sheet' });
  const dl = h('a', { class: 'btn', download: '' }, 'Download Excel');

  const monthSel = h('select', { id: 'r-month', onchange: (e) => { RP.month = e.target.value; load(); } }, monthOptions(dataMonths).map((m) => opt(m, monthLabel(m), m === RP.month)));
  const phSel = h('select', { id: 'r-ph', onchange: (e) => { RP.pharmacy = e.target.value; load(); } }, opt('', 'All pharmacies', !RP.pharmacy), cfg.pharmacies.map((p) => opt(p.id, p.name, String(p.id) === RP.pharmacy)));

  function tally(sections) {
    return h('table', { class: 'tally' }, h('tbody', null, sections.map((s) => [
      h('tr', { class: 'sec' }, h('th', null, s.title), h('th', { class: 'n' }, s.total)),
      s.rows.map((r) => h('tr', { class: r.count ? '' : 'zero' }, h('td', null, r.label), h('td', { class: 'n' }, r.count))),
    ])));
  }

  async function load() {
    const q = new URLSearchParams({ month: RP.month, pharmacy: RP.pharmacy });
    dl.href = `/api/nearmiss/report.xlsx?${q}`;
    let rep;
    try { rep = await api(`/api/nearmiss/report?${q}`); } catch (e) { out.replaceChildren(h('div', { class: 'card' }, e.message)); return; }
    const sum = (a) => a.reduce((n, x) => n + x.count, 0);
    const pid = rep.pharmacy ? rep.pharmacy.id : null;
    const savedEl = h('span', { class: 'saved no-print' });
    const recInputs = {};
    let submitted, dept;

    const save = debounce(async () => {
      try {
        await api('/api/nearmiss/report/meta', { method: 'PUT', body: {
          month: rep.month, pharmacy_id: pid, submitted_by: submitted.value, department: dept.value,
          recs: Object.fromEntries(Object.entries(recInputs).map(([k, el]) => [k, el.value])) } });
        savedEl.textContent = 'Saved';
      } catch (e) { savedEl.textContent = ''; toast(e.message, true); }
    }, 600);
    const touched = () => { savedEl.textContent = 'Saving…'; save(); };

    const recTotal = h('th', { class: 'n' }, sum(rep.recs));
    const recRows = rep.recs.map((r) => {
      let cell;
      if (pid) {
        const el = h('input', { type: 'number', min: 0, max: 9999, value: String(r.count), 'aria-label': r.label, oninput: () => {
          recTotal.textContent = Object.values(recInputs).reduce((n, i) => n + (parseInt(i.value, 10) || 0), 0); touched(); } });
        recInputs[r.key] = el; cell = el;
      } else cell = r.count;
      return h('tr', { class: pid || r.count ? '' : 'zero' }, h('td', null, r.label), h('td', { class: 'n' }, cell));
    });

    if (pid) {
      submitted = h('input', { type: 'text', value: rep.meta.submitted_by, placeholder: 'Name', 'aria-label': 'Submitted by', maxlength: 120, oninput: touched });
      dept = h('input', { type: 'text', value: rep.meta.department, 'aria-label': 'Department', maxlength: 160, oninput: touched });
    }
    const head = h('div', { class: 'rep-head' },
      h('div', null, h('div', { class: 'k' }, 'Pharmacy'), h('div', { class: 'v' }, rep.pharmacy ? rep.pharmacy.name : 'All pharmacies')),
      h('div', null, h('div', { class: 'k' }, 'Month'), h('div', { class: 'v' }, monthLabel(rep.month))),
      h('div', null, h('div', { class: 'k' }, 'Department'), pid ? dept : h('div', { class: 'v' }, '–')),
      h('div', null, h('div', { class: 'k' }, 'Submitted by'), pid ? submitted : h('div', { class: 'v' }, '–')));

    const drugsCard = h('section', { class: 'card' }, h('h2', null, 'Drugs most frequently involved in near miss errors'),
      rep.drugs.length ? h('table', { class: 'tally' },
        h('thead', null, h('tr', null, h('th', { style: 'width:44px' }, '#'), h('th', null, 'Drug involved'), h('th', { class: 'n' }, 'Frequency'))),
        h('tbody', null, rep.drugs.map((d, i) => h('tr', null, h('td', null, i + 1),
          h('td', null, d.name, d.count > 1 ? h('span', { class: 'repeat' }, '  repeated') : null), h('td', { class: 'n' }, d.count)))))
        : h('p', { class: 'hint' }, 'No drugs recorded for this period.'),
      h('p', { class: 'hint' }, 'Drugs that show repeated human errors must be listed here.'));

    out.replaceChildren(
      h('section', { class: 'card' },
        h('div', { class: 'print-only' }, h('h1', null, 'Pharmacy Services Near Miss Summary Report')),
        h('div', { class: 'kpis', style: 'margin-bottom:18px' },
          h('div', null, h('div', { class: 'big' }, rep.total), h('div', { class: 'hint' }, rep.total === 1 ? 'near miss' : 'near misses')),
          h('div', null, h('div', { class: 'big' }, rep.adverseDiscussed), h('div', { class: 'hint' }, 'adverse event discussions completed'))),
        head, h('div', null, savedEl),
        rep.total === 0 ? h('p', { class: 'hint' }, 'No near misses were logged for this period.') : null),
      h('div', { class: 'rep-cols', style: 'margin-top:16px' },
        h('section', { class: 'card' }, h('h2', null, 'Table 1: Near miss error report'), tally([
          { title: 'Number of errors for the month', total: rep.total, rows: [] },
          { title: 'Error code / type of error', total: rep.total, rows: rep.types },
          { title: 'Time of day', total: sum(rep.times), rows: rep.times },
          { title: 'Personnel involved', total: sum(rep.personnel), rows: rep.personnel },
          { title: 'Reported by', total: sum(rep.reportedBy), rows: rep.reportedBy },
        ])),
        h('div', { class: 'stack' },
          h('section', { class: 'card' }, h('h2', null, 'Table 2'), tally([
            { title: 'Possible causes (non-exhaustive)', total: sum(rep.causes), rows: rep.causes },
            { title: 'Action taken', total: sum(rep.actions), rows: rep.actions },
          ])),
          h('section', { class: 'card' }, h('h2', null, 'Recommendations'),
            h('table', { class: 'tally' }, h('tbody', null, h('tr', { class: 'sec' }, h('th', null, 'Entered by the pharmacy each month'), recTotal), recRows)),
            h('p', { class: 'hint no-print' }, pid ? 'Type the monthly counts here. They save automatically.' : 'Choose a single pharmacy to enter these. Totals shown are the sum across pharmacies.')))),
      h('div', { style: 'margin-top:16px' }, drugsCard),
      rep.byPharmacy ? h('section', { class: 'card', style: 'margin-top:16px' }, h('h2', null, 'Near misses by pharmacy'),
        h('table', { class: 'tally' }, h('tbody', null, rep.byPharmacy.map((p) => h('tr', { class: p.count ? '' : 'zero' }, h('td', null, h('a', { href: '#/report', onclick: (e) => { e.preventDefault(); RP.pharmacy = String(p.id); phSel.value = RP.pharmacy; load(); } }, p.name)), h('td', { class: 'n' }, p.count)))))) : null);
  }

  const root = h('div', null,
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Monthly report'), h('p', null, 'Totals in the same layout as the summary report.')),
      h('div', { class: 'report-controls' },
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'r-month' }, 'Month'), monthSel),
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'r-ph' }, 'Pharmacy'), phSel),
        dl, h('button', { class: 'btn', onclick: () => {
          const q = new URLSearchParams({ month: RP.month, inline: '1' });
          if (RP.pharmacy) q.set('pharmacy', RP.pharmacy);
          window.open('/api/nearmiss/report.pdf?' + q, '_blank', 'noopener');
        } }, 'Print / PDF'))),
    out);
  await load();
  return root;
}

/* ------------------------------------------------------------ router */
function setDrugs(list) {
  S.drugs = list.map(([id, name]) => ({ id, name, k: name.toLowerCase() }));
}

async function route() {
  const [, name = 'new', arg] = (location.hash || '#/new').split('/');
  document.querySelectorAll('[data-route]').forEach((a) => a.classList.toggle('on', a.dataset.route === (name === 'edit' ? 'records' : name)));
  try {
    let node;
    if (name === 'edit') node = formView(await api(`/api/nearmiss/records/${parseInt(arg, 10)}`));
    else if (name === 'records') node = await recordsView();
    else if (name === 'report') node = await reportView();
    else node = formView(null);
    view.replaceChildren(node);
    window.scrollTo(0, 0);
  } catch (e) {
    view.replaceChildren(h('div', { class: 'card empty' }, h('h2', null, 'Something went wrong'), h('p', null, e.message),
      h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again')));
  }
}

async function start() {
  try {
    const [cfg, drugs] = await Promise.all([api('/api/nearmiss/config'), api('/api/nearmiss/drugs')]);
    S.cfg = cfg; setDrugs(drugs);
  } catch (e) {
    view.replaceChildren(h('div', { class: 'card empty' }, h('h2', null, "Can't load the app"), h('p', null, e.message), h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again')));
    return;
  }
  window.addEventListener('hashchange', route);
  route();
}
start();
})();
