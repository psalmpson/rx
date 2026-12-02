(() => {
'use strict';
const { $ } = window.CI;

/* Admin PIN is shared with the home page and the near-miss tool. It is kept in
   memory only and locks itself after 15 idle minutes. */
const IDLE_MS = 15 * 60 * 1000;
let pin = null, lastUse = 0;
const unlocked = () => !!pin && Date.now() - lastUse < IDLE_MS;
const touch = () => { lastUse = Date.now(); };
function lock() { pin = null; }
setInterval(() => { if (pin && !unlocked()) lock(); }, 30000);

async function adminFetch(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), 'X-Admin-Pin': pin || '' } });
  if (res.status === 403 || res.status === 429) lock(); else touch();
  return res;
}
async function errorText(res) {
  try { return (await res.json()).detail || res.statusText; } catch { return res.statusText; }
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
        <p>${status.configured ? 'Deleting records needs the admin PIN. The same PIN opens the settings panel on the home page.'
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
      if (res.ok) { pin = val; touch(); finish(true); }
      else { err.textContent = await errorText(res); input.select(); }
    };
    dlg.showModal();
    if (input) setTimeout(() => input.focus(), 0);
  });
}

window.CIAdmin = { ensure, fetch: adminFetch, lock, unlocked };
})();
