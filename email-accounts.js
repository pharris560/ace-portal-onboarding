/* Email Accounts card (Administrator dashboard). Talks only to /.netlify/functions/email-admin
   with the signed session token from admin-login (adminToken in index.html). All text is
   written with textContent, never innerHTML, so names from Airtable can't inject markup. */
(function () {
  const API = '/.netlify/functions/email-admin';
  const ROLE_BY_BOARD = { 'Chair': 'boardchair', 'Vice Chair': 'boardvicechair', 'Secretary': 'boardsecretary', 'Financial Chair': 'boardfinancialchair' };
  for (let i = 1; i <= 10; i++) ROLE_BY_BOARD[`Officer ${i}`] = `boardofficer${i}`;
  let state = { accounts: [], candidates: { staff: [], board: [] }, roleKeys: {}, existingMailboxes: [] };
  let searchText = ''; /* the "find a user" box; kept across re-renders */
  let draft = [];      /* people waiting to be previewed/created */
  let previewRows = null;
  let tab = 'accounts';
  let openPanel = null; /* {id, kind} */
  let formOpen = false;        /* the "New email account" panel */
  let previewFrom = 'form';    /* which panel shows the review table: 'form' (one person) or 'bulk' */
  let banner = null;           /* success message after a request */
  let form = { first: '', last: '', email: '', mobile: '', type: 'Staff', role: '', holderId: '' };
  /* Actions the n8n Google workers can carry out for the buttons in the row. Delete has its own button (below).
     Add a name here ('forwarding','handover','offboard','resend') when a worker supports it. */
  const LIVE = new Set(['reset', 'disable', 'reenable', 'resend']);
  /* Which account-changing buttons a row may show. The server checks the same rules again. */
  function rowActions(a) {
    const staffRow = a.holderType === 'Staff' && a.kind === 'Personal' && !a.pending;
    return { remove: staffRow && (a.status === 'Active' || a.status === 'Disabled'), disable: staffRow && a.status === 'Active',
      reenable: staffRow && a.status === 'Disabled', reset: staffRow && a.status === 'Active', resend: staffRow && a.status === 'Active' };
  }

  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in (attrs || {})) {
      if (k === 'class') e.className = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    kids.flat(Infinity).forEach(c => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return e;
  }
  const btn = (label, fn, cls) => h('button', { class: 'neu-btn px-3 py-1.5 rounded-lg text-sm ' + (cls || 'neon-text-subtle'), onclick: fn, type: 'button' }, label);
  const input = (ph, val, cls) => { const i = h('input', { class: 'neu-input px-3 py-2 rounded-lg text-base ' + (cls || ''), placeholder: ph, type: 'text' }); i.value = val || ''; return i; };
  const toast = (m, t) => (typeof showToast === 'function' ? showToast(m, t || 'success') : console.log(m));

  async function call(body) {
    if (typeof adminToken === 'undefined' || !adminToken) return { error: 'Please sign out and sign in again as an Administrator.' };
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + adminToken }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      return r.ok ? j : { error: j.error || 'Request failed' };
    } catch (_) { return { error: 'Could not reach the server.' }; }
  }

  async function load() {
    const root = $('email-accounts-card'); if (!root) return;
    const res = await call({ action: 'overview' });
    if (res.error) { root.replaceChildren(h('p', { class: 'text-sm text-red-400 text-center py-6' }, res.error)); return; }
    state = res; render();
  }


  /* ---------- rendering ---------- */
  function field(label, el, hint) {
    return h('label', { class: 'block' }, h('span', { class: 'block text-sm text-gray-400 mb-1' }, label), el,
      hint ? h('span', { class: 'block text-xs text-gray-500 mt-1' }, hint) : null);
  }
  const showForm = () => { setTimeout(() => { const x = $('ea-form'); if (x && x.scrollIntoView) x.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 0); };
  function openForm(prefill) {
    formOpen = true; previewRows = null; previewFrom = 'form';
    form = Object.assign({ first: '', last: '', email: '', mobile: '', type: 'Staff', role: '', holderId: '' }, prefill || {});
    tab = 'accounts'; render(); showForm();
  }

  function render() {
    const root = $('email-accounts-card'); if (!root) return;
    const tabs = [['accounts', 'Accounts'], ['bulk', 'Add several people']].map(([k, l]) =>
      h('button', { type: 'button', onclick: () => { tab = k; if (previewFrom === 'bulk') previewRows = null; render(); }, class: 'px-3 py-1.5 rounded-lg text-base ' + (tab === k ? 'neu-btn neon-text' : 'text-gray-400') }, l));
    root.replaceChildren(
      h('div', { class: 'flex items-center justify-between mb-2 flex-wrap gap-2' },
        h('h3', { class: 'font-display text-base font-bold neon-text' }, 'Create Email Accounts'),
        h('div', { class: 'flex items-center gap-3' },
          h('a', { class: 'text-sm underline neon-text-subtle', href: 'email-setup.html', target: '_blank', rel: 'noopener' }, 'Setup guide for new users'),
          btn('↻ Refresh', load))),
      h('p', { class: 'text-base text-gray-500 mb-4' }, 'Create @flyace.org addresses in Google Workspace. Each new person gets a welcome email at their personal address and a temporary password by text. Passwords are never shown or stored here.'),
      banner ? h('div', { id: 'ea-banner', class: 'rounded-xl p-3 mb-4 text-base flex items-start justify-between gap-3', style: 'border:2px solid #15803d;background:#dcfce7;color:#14532d;font-weight:600' },
        h('span', {}, banner), btn('Dismiss', () => { banner = null; render(); }, 'text-gray-400')) : null,
      renderNewAccount(),
      renderFind(),
      h('div', { class: 'flex gap-2 mb-4' }, tabs),
      tab === 'accounts' ? renderAccounts() : renderBulk());
  }

  /* ---------- one new account: Step 1 (who) -> Step 2 (check and create) ---------- */
  function renderNewAccount() {
    if (!formOpen) return h('div', { class: 'mb-5' },
      h('button', { type: 'button', id: 'ea-new', class: 'neu-btn neon-text px-5 py-3 rounded-xl text-base font-bold', onclick: () => openForm() }, '＋ New email account'));
    const inReview = !!(previewRows && previewFrom === 'form');
    const box = h('div', { class: 'neu-raised rounded-xl p-4 mb-5 space-y-3', id: 'ea-form' },
      h('div', { class: 'flex items-center justify-between' },
        h('h4', { class: 'text-base font-bold text-white' }, 'New email account'),
        h('span', { class: 'text-sm text-gray-500' }, inReview ? 'Step 2 of 2: check and create' : 'Step 1 of 2: who is it for?')));
    if (inReview) { box.append(renderPreview('form')); return box; }

    const people = [...state.candidates.staff, ...state.candidates.board];
    const f = input('First name', form.first), l = input('Last name', form.last), e = input('name@gmail.com', form.email), m = input('404-555-0123', form.mobile);
    f.id = 'ea-first'; l.id = 'ea-last'; e.id = 'ea-email'; m.id = 'ea-mobile'; e.type = 'email'; m.type = 'tel';
    [f, l, e, m].forEach(x => { x.autocomplete = 'off'; x.classList.add('w-full'); });
    const type = h('select', { id: 'ea-type', class: 'neu-input px-3 py-2 rounded-lg text-base w-full' },
      h('option', { value: 'Staff', selected: form.type === 'Staff' }, 'Staff'), h('option', { value: 'Board Member', selected: form.type === 'Board Member' }, 'Board member'));
    const role = h('select', { id: 'ea-role', class: 'neu-input px-3 py-2 rounded-lg text-base w-full' },
      h('option', { value: '' }, 'Personal address (first.last@flyace.org)'),
      Object.entries(state.roleKeys).map(([k, v]) => h('option', { value: k, selected: form.role === k }, k + '@  (' + v + ')')));
    const roleBox = field('Address type', role, 'Board members can have their own address or a seat address that is handed to the next person.');
    const syncRole = () => { roleBox.style.display = type.value === 'Board Member' ? '' : 'none'; };
    syncRole();
    const pick = h('select', { id: 'ea-pick', class: 'neu-input px-3 py-2 rounded-lg text-base w-full' },
      h('option', { value: '' }, people.length ? 'Pick someone from your Staff or Board Members lists (optional)…' : 'Everyone in Staff and Board Members already has an address'),
      people.map((p, i) => h('option', { value: i }, `${p.first} ${p.last}  ·  ${p.holderType}${p.boardRole ? ' · ' + String(p.boardRole).trim() : ''}`)));
    pick.addEventListener('change', () => {
      const p = people[pick.value]; if (!p) return;
      f.value = p.first; l.value = p.last; e.value = p.personalEmail || ''; m.value = p.mobile || '';
      type.value = p.holderType === 'Board Member' ? 'Board Member' : 'Staff';
      role.value = ROLE_BY_BOARD[String(p.boardRole || '').trim()] || '';
      form.holderId = p.holderId || ''; syncRole(); save();
    });
    const save = () => { form = { ...form, first: f.value, last: l.value, email: e.value, mobile: m.value, type: type.value, role: type.value === 'Board Member' ? role.value : '' }; };
    [f, l, e, m, role].forEach(x => x.addEventListener('input', save));
    type.addEventListener('change', () => { syncRole(); save(); });
    box.append(
      field('Start from someone already in Airtable', pick),
      h('div', { class: 'grid grid-cols-1 md:grid-cols-2 gap-3' },
        field('First name', f), field('Last name', l),
        field('Personal email', e, 'The welcome email goes here. It must not be an @flyace.org address.'),
        field('Mobile number', m, 'The temporary password is texted here.'),
        field('This person is', type), roleBox),
      h('div', { class: 'flex gap-2 pt-1' },
        h('button', { type: 'button', id: 'ea-review', class: 'neu-btn neon-text px-5 py-2.5 rounded-xl text-base font-bold', onclick: () => {
          save();
          if (!form.first.trim() || !form.last.trim()) { toast('Enter a first and last name', 'error'); return; }
          draft = [{ first: form.first, last: form.last, personalEmail: form.email, mobile: form.mobile, holderType: form.type, holderId: form.holderId || '', roleKey: form.role }];
          runPreview('form');
        } }, 'Review →'),
        btn('Cancel', () => { formOpen = false; previewRows = null; render(); }, 'text-gray-400')));
    return box;
  }

  /* ---------- find a user: does this person already have an @flyace.org address? ---------- */
  const norm = (v) => String(v || '').toLowerCase();
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const matches = (hay, q) => q.every(t => hay.includes(t));
  function findResults(text) {
    const q = norm(text).split(/\s+/).filter(Boolean);
    if (!q.length) return null;
    const accounts = state.accounts.filter(a => matches(norm([a.address, a.displayName, a.holderName, a.holderType, a.roleKey, a.personalEmail, a.mobile, digits(a.mobile), a.status].join(' ')), q));
    const taken = new Set(state.accounts.map(a => norm(a.address)));
    const legacy = (state.existingMailboxes || []).filter(m => !taken.has(norm(m)) && matches(norm(m), q));
    const without = [...state.candidates.staff, ...state.candidates.board].filter(p => matches(norm([p.first, p.last, p.personalEmail, p.mobile, digits(p.mobile), p.holderType, p.boardRole].join(' ')), q));
    return { accounts, legacy, without };
  }
  function renderFind() {
    const box = h('div', { class: 'mb-4' });
    const inp = h('input', { type: 'search', id: 'ea-find', class: 'neu-input text-base px-4 py-2.5 rounded-xl w-full', placeholder: 'Find a user: name, @flyace.org address, personal email or mobile…', autocomplete: 'off', 'aria-label': 'Find a user to see if they already have an ACE email address' });
    inp.value = searchText;
    const out = h('div', { id: 'ea-find-results', 'aria-live': 'polite' });
    const paint = () => out.replaceChildren(...resultsView(findResults(searchText)));
    inp.addEventListener('input', () => { searchText = inp.value; paint(); });
    paint();
    box.append(inp, out);
    return box;
  }
  function resultsView(r) {
    if (!r) return [];
    const nothing = !r.accounts.length && !r.legacy.length && !r.without.length;
    const card = (kids) => h('div', { class: 'neu-raised rounded-xl p-3 mt-3 space-y-2' }, kids);
    const title = (t) => h('p', { class: 'text-sm text-gray-500 uppercase tracking-widest' }, t);
    const out = [];
    if (r.accounts.length) out.push(card([title(`Already has an @flyace.org address (${r.accounts.length})`), ...r.accounts.map(a =>
      h('div', { class: 'flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2' },
        h('div', {}, h('div', { class: 'text-white text-base' }, a.address), h('div', { class: 'text-sm text-gray-500' }, [a.displayName || a.holderName, a.kind === 'Role' ? 'Role address' : a.holderType, a.personalEmail].filter(Boolean).join(' · '))),
        h('div', { class: 'flex items-center gap-2' }, badge(a), btn('View', () => { tab = 'accounts'; previewRows = null; render(); }))))]));
    if (r.legacy.length) out.push(card([title(`Already has a Google mailbox (${r.legacy.length})`), ...r.legacy.map(m =>
      h('div', { class: 'text-base text-white' }, m, h('span', { class: 'text-sm text-gray-500' }, '  · already has a Google mailbox (not managed from this card yet)')))]));
    if (r.without.length) out.push(card([title(`In Staff / Board Members, no @flyace.org address yet (${r.without.length})`), ...r.without.map(p =>
      h('div', { class: 'flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2' },
        h('div', {}, h('div', { class: 'text-white text-base' }, `${p.first} ${p.last}`.trim()), h('div', { class: 'text-sm text-gray-500' }, [p.holderType, p.boardRole, p.personalEmail].filter(Boolean).join(' · '))),
        btn('Create address', () => { draft = [{ ...p, roleKey: '' }]; formOpen = true; tab = 'accounts'; runPreview('form').then(showForm); }, 'neon-text')))]));
    if (nothing) out.push(card([h('p', { class: 'text-base text-gray-300' }, 'No match. This person has no @flyace.org address and is not an active person in Staff or Board Members.'),
      h('p', { class: 'text-sm text-gray-500' }, 'If they should have an address, click "Add them" to fill in their details.'),
      btn('Add them →', () => openForm())]));
    return out;
  }


  function statusInfo(a) {
    if (a.status === 'Error') return { text: 'Needs attention', col: '#ef4444', hint: a.lastError || 'Something went wrong. Check the Google Admin console.' };
    if (a.pending === 'Create' || a.status === 'Waiting for move') return { text: 'Waiting to be created', col: '#7c3aed', hint: 'Google creates it within about 5 minutes. Press Refresh to check.' };
    if (a.status === 'Creating') return { text: 'Creating now…', col: '#3b82f6', hint: '' };
    if (a.deleting) return { text: 'Being deleted', col: '#7c3aed', hint: 'Google removes it within about 5 minutes. Press Refresh to check.' };
    if (a.pending === 'Disable' || a.pending === 'Re-enable' || a.pending === 'Reset password' || a.pending === 'Resend welcome') return { text: 'Queued: ' + a.pending, col: '#7c3aed', hint: 'Google applies it within about 5 minutes. Press Refresh to check.' };
    if (a.pending) return { text: 'Queued: ' + a.pending, col: '#7c3aed', hint: 'This change is not connected to Google yet. Make it in the Google Admin console.' };
    if (a.status === 'Active') return { text: 'Active', col: '#22c55e', hint: '' };
    if (a.status === 'Disabled') return { text: 'Disabled', col: '#f97316', hint: '' };
    return { text: a.status || '—', col: '#9ca3af', hint: '' };
  }
  /* darker text shades so status pills stay readable on the pale card */
  const FG = { '#7c3aed': '#5b21b6', '#22c55e': '#15803d', '#3b82f6': '#1d4ed8', '#ef4444': '#b91c1c', '#f97316': '#c2410c' };
  const badge = (a) => { const s = statusInfo(a); return h('span', { class: 'text-sm px-2 py-0.5 rounded-full', style: `border:1px solid ${s.col};background:${s.col}1f;color:${FG[s.col] || s.col};font-weight:600` }, s.text); };

  function renderAccounts() {
    if (!state.accounts.length) return h('p', { class: 'text-sm text-gray-500 text-center py-8' }, 'No accounts requested yet. Click "New email account" above to start.');
    const showActions = state.accounts.some(a => { const r = rowActions(a); return r.remove || r.disable || r.reenable || r.reset || r.resend; });
    const act = (name, b) => (LIVE.has(name) ? b : null);
    const rows = state.accounts.map(a => {
      const s = statusInfo(a);
      return [
        h('tr', { class: 'border-b border-gray-800' },
          h('td', { class: 'py-2 px-2' }, h('div', { class: 'text-white text-base' }, a.address), h('div', { class: 'text-sm text-gray-500' }, a.displayName)),
          h('td', { class: 'py-2 px-2 text-base text-gray-400' }, a.kind === 'Role' ? 'Role' : a.holderType || 'Personal'),
          h('td', { class: 'py-2 px-2' }, badge(a), s.hint ? h('div', { class: 'text-sm mt-1 ' + (a.status === 'Error' ? 'text-red-400' : 'text-gray-500') }, s.hint) : null),
          showActions ? h('td', { class: 'py-2 px-2' }, h('div', { class: 'flex flex-wrap gap-1.5' },
            rowActions(a).reset ? act('reset', btn('Reset password', () => simple(a, 'reset', 'Set a new temporary password for ' + a.address + ' and text it to the number on file? The old password stops working.'))) : null,
            rowActions(a).resend ? act('resend', btn('Resend welcome', () => simple(a, 'resend', 'Email the welcome message again to the personal email on file for ' + a.address + '? Their password is not changed. If they have already signed in, use Reset password instead.'))) : null,
            rowActions(a).disable ? act('disable', btn('Disable', () => simple(a, 'disable', 'Block sign-in for ' + a.address + '? Mail is kept and you can re-enable it later.'))) : null,
            rowActions(a).reenable ? act('reenable', btn('Re-enable', () => simple(a, 'reenable', 'Allow ' + a.address + ' to sign in again?'))) : null,
            rowActions(a).remove ? btn('Delete', () => deleteAccount(a), 'text-red-600') : null)) : null),
        openPanel && openPanel.id === a.id ? h('tr', {}, h('td', { colspan: 4, class: 'p-3' }, panel(a))) : null];
    });
    return h('div', {},
      h('div', { class: 'overflow-x-auto' }, h('table', { class: 'w-full text-sm' },
        h('thead', {}, h('tr', { class: 'text-sm text-gray-500 uppercase tracking-widest border-b border-gray-800' },
          ['Address', 'Type', 'Status'].concat(showActions ? ['Actions'] : []).map(t => h('th', { class: 'text-left py-2 px-2 font-medium' }, t)))),
        h('tbody', {}, rows))),
      h('p', { class: 'text-sm text-gray-500 mt-3' }, 'Forwarding, hand-over and offboarding are not connected to Google yet. (Delete, Disable, Re-enable, Reset password and Resend welcome are connected, for staff accounts only.) For now, make the others in the Google Admin console (admin.google.com → Directory → Users).'));
  }

  async function deleteAccount(a) {
    const typed = window.prompt('You are about to DELETE the Google account ' + a.address + (a.holderName ? ' (' + a.holderName + ')' : '') + '.\n\nTheir mailbox and files in Google are removed and they can no longer sign in. Google can restore an account for about 20 days.\n\nType DELETE (capital letters) to confirm:');
    if (typed !== 'DELETE') { if (typed !== null) toast('Nothing was deleted, because DELETE was not typed exactly.', 'error'); return; }
    const r = await call({ action: 'delete', id: a.id, confirm: 'DELETE' });
    r.error ? toast(r.error, 'error') : (toast('Deletion requested. Google removes it within about 5 minutes.', 'success'), load());
  }

  function toggle(id, kind) { openPanel = openPanel && openPanel.id === id && openPanel.kind === kind ? null : { id, kind }; render(); }

  async function simple(a, action, confirmMsg) {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    const r = await call({ action, id: a.id });
    r.error ? toast(r.error, 'error') : (toast('Requested. Google applies it within about 5 minutes.', 'success'), load());
  }

  function panel(a) {
    const wrap = h('div', { class: 'neu-raised rounded-xl p-4 space-y-3' });
    const done = async (body) => { const r = await call(body); if (r.error) toast(r.error, 'error'); else { toast('Saved', 'success'); openPanel = null; load(); } };
    if (openPanel.kind === 'fwd') {
      const on = h('input', { type: 'checkbox' }); on.checked = a.forwarding;
      const to = input('Forward to (any email address)', a.forwardTo, 'w-full');
      const keep = h('input', { type: 'checkbox' }); keep.checked = true;
      wrap.append(h('label', { class: 'flex items-center gap-2 text-base text-gray-300' }, on, 'Forward new mail'), to,
        h('label', { class: 'flex items-center gap-2 text-base text-gray-300' }, keep, 'Also keep a copy in this mailbox'),
        btn('Save forwarding', () => done({ action: 'forwarding', id: a.id, enabled: on.checked, forwardTo: to.value, keepCopy: keep.checked })));
    } else if (openPanel.kind === 'off') {
      const sel = h('select', { class: 'neu-input px-3 py-2 rounded-lg text-base w-full' }, h('option', { value: '' }, 'Choose a teammate to receive this mail…'),
        state.accounts.filter(x => x.id !== a.id && x.address && x.status !== 'Disabled').map(x => h('option', { value: x.address }, `${x.displayName || x.address} (${x.address})`)));
      const reply = h('textarea', { class: 'neu-input px-3 py-2 rounded-lg text-base w-full', rows: 3, placeholder: 'Optional auto-reply, e.g. "Jane has left ACE. Please contact Tom at tom@flyace.org."' });
      wrap.append(h('p', { class: 'text-base text-gray-400' }, `Blocks sign-in for ${a.address}, forwards new mail to the teammate, and gives them access to the old mailbox and its history.`), sel, reply,
        btn('Offboard', () => sel.value ? done({ action: 'offboard', id: a.id, forwardTo: sel.value, autoReply: reply.value }) : toast('Choose a teammate first', 'error')));
    } else if (openPanel.kind === 'hand') {
      const f = input('First name'), l = input('Last name'), e = input('Personal email'), m = input('Mobile (for the temporary password)');
      const pick = h('select', { class: 'neu-input px-3 py-2 rounded-lg text-base w-full' }, h('option', { value: '' }, 'Or pick a board member from Airtable…'),
        state.candidates.board.map((p, i) => h('option', { value: i }, `${p.first} ${p.last}`)));
      let holderId = '';
      pick.addEventListener('change', () => { const p = state.candidates.board[pick.value]; if (!p) return; f.value = p.first; l.value = p.last; e.value = p.personalEmail; m.value = p.mobile; holderId = p.holderId; });
      wrap.append(h('p', { class: 'text-base text-gray-400' }, `Hands ${a.address} (currently ${a.holderName || 'unassigned'}) to a new person. The previous holder is signed out everywhere and locked out; the new holder gets a temporary password by text.`),
        pick, h('div', { class: 'grid grid-cols-2 gap-2' }, f, l, e, m),
        btn('Hand over', () => window.confirm('Lock out the current holder of ' + a.address + '?') && done({ action: 'handover', id: a.id, newHolder: { first: f.value, last: l.value, personalEmail: e.value, mobile: m.value, holderId } })));
    }
    return wrap;
  }


  /* ---------- adding several people at once ---------- */
  function renderBulk() {
    const mk = (p, group) => {
      const roleSel = group === 'board' ? h('select', { class: 'neu-input px-2 py-1 rounded-lg text-sm' },
        h('option', { value: '' }, 'Personal address'), Object.entries(state.roleKeys).map(([k, v]) => h('option', { value: k, selected: ROLE_BY_BOARD[String(p.boardRole || '').trim()] === k }, k + '@ (' + v + ')'))) : null;
      const cb = h('input', { type: 'checkbox' });
      return { cb, p, roleSel, el: h('label', { class: 'flex items-center gap-3 text-base text-gray-300 py-1' }, cb, `${p.first} ${p.last}`, h('span', { class: 'text-gray-500' }, String(p.boardRole || '').trim()), roleSel) };
    };
    const staff = state.candidates.staff.map(p => mk(p, 'staff')), board = state.candidates.board.map(p => mk(p, 'board'));
    const section = (title, list, empty) => h('div', {}, h('p', { class: 'text-sm text-gray-500 uppercase tracking-widest mb-2' }, title),
      list.length ? list.map(x => x.el) : h('p', { class: 'text-base text-gray-500' }, empty));
    const total = staff.length + board.length;
    const lists = h('details', { class: 'neu-raised rounded-xl p-4', open: total > 0 && total <= 8 },
      h('summary', { class: 'cursor-pointer text-base text-white' }, `From your Staff and Board Members lists (${total} without an address)`),
      h('div', { class: 'space-y-4 mt-3' },
        section('Active Staff without an ACE address', staff, 'Everyone active in Staff already has an address.'),
        section('Active Board Members without an ACE address', board, 'No board members waiting. Add them to the Board Members table in Airtable first.'),
        btn('Review addresses →', () => {
          draft = [...staff, ...board].filter(x => x.cb.checked).map(x => ({ ...x.p, roleKey: x.roleSel ? x.roleSel.value : '' }));
          draft.length ? runPreview('bulk') : toast('Tick at least one person', 'error');
        }, 'neon-text')));
    const sheet = h('details', { class: 'neu-raised rounded-xl p-4' },
      h('summary', { class: 'cursor-pointer text-base text-white' }, 'From a spreadsheet (CSV)'), h('div', { class: 'mt-3' }, renderUpload()));
    const box = h('div', { class: 'space-y-4' }, h('p', { class: 'text-base text-gray-400' }, 'For two or more people. To add just one person, use the "New email account" button at the top.'), lists, sheet);
    if (previewRows && previewFrom === 'bulk') box.append(h('div', { class: 'neu-raised rounded-xl p-4 space-y-3' }, h('h4', { class: 'text-base font-bold text-white' }, 'Check and create'), renderPreview('bulk')));
    return box;
  }

  /* Sample file: every example uses @example.com so it can never become a real account (those rows are skipped on upload). */
  const TEMPLATE = [
    'first,last,personalEmail,mobile,type,role',
    'Jane,Doe,jane.doe@example.com,404-555-0123,staff,',
    'Sam,Lee,sam.lee@example.com,404-555-0199,board,boardfinancialchair',
    'Maria,Garcia-Lopez,maria.garcia@example.com,(678) 555-0142,board,',
    ''
  ].join('\r\n');
  function downloadTemplate() {
    const blob = new Blob(['\uFEFF' + TEMPLATE], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: 'ace-email-accounts-template.csv' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderUpload() {
    const ta = h('textarea', { class: 'neu-input px-3 py-2 rounded-lg text-base w-full font-mono', rows: 6, placeholder: 'Paste rows here, or choose a .csv file below' });
    const file = h('input', { type: 'file', accept: '.csv,text/csv', class: 'neu-input text-base' });
    file.addEventListener('change', () => { const r = new FileReader(); r.onload = () => { ta.value = String(r.result); }; file.files[0] && r.readAsText(file.files[0]); });
    const tpl = h('div', {}, btn('⬇ Download sample CSV template', downloadTemplate, 'neon-text'),
      h('p', { class: 'text-sm text-gray-500 mt-1' }, 'Opens in Excel, Numbers or Google Sheets. The three example rows use @example.com and are skipped automatically, so you can leave them or delete them.'));
    const box = h('div', { class: 'space-y-3' },
      h('p', { class: 'text-base text-gray-400' }, 'Columns: first, last, personalEmail, mobile, type (staff or board), role (optional: boardchair, boardvicechair, boardsecretary, boardfinancialchair, boardofficer1–boardofficer10). Up to 100 rows.'),
      tpl, file, ta,
      btn('Review addresses →', () => {
        const all = parseCsv(ta.value);
        draft = all.filter(r => !/@example\.com$/i.test(r.personalEmail.trim()));
        if (all.length > draft.length) toast((all.length - draft.length) + ' example row(s) skipped', 'success');
        draft.length ? runPreview('bulk') : toast('No rows found', 'error');
      }, 'neon-text'));
    return box;
  }
  function parseCsv(text) {
    text = String(text).replace(/^\uFEFF/, '');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
      else cur += c;
    }
    row.push(cur); if (row.some(x => x.trim())) rows.push(row);
    if (rows[0] && /^first/i.test(rows[0][0].trim())) rows.shift();
    return rows.slice(0, 100).map(r => ({ first: r[0] || '', last: r[1] || '', personalEmail: r[2] || '', mobile: r[3] || '',
      holderType: /^b/i.test((r[4] || '').trim()) ? 'Board Member' : 'Staff', roleKey: (r[5] || '').trim().toLowerCase() }));
  }


  async function runPreview(from) {
    if (from) previewFrom = from;
    const r = await call({ action: 'preview', people: draft });
    if (r.error) { toast(r.error, 'error'); return; }
    previewRows = r.rows; render();
  }
  function renderPreview(from) {
    const addrInputs = [];
    const body = previewRows.map((r, i) => {
      const a = input('address', r.address.replace(/@flyace\.org$/, ''), 'w-40'); a.disabled = r.kind === 'Role'; addrInputs.push(a);
      return h('tr', { class: 'border-b border-gray-800 align-top' },
        h('td', { class: 'py-2 px-2 text-base text-white' }, `${r.first} ${r.last}`, h('div', { class: 'text-sm text-gray-500' }, r.kind === 'Role' ? 'Role address' : r.holderType),
          h('div', { class: 'text-xs text-gray-500 mt-1' }, 'Welcome email: ' + (r.personalEmail || '—') + ' · Password text: ' + (r.mobile || '—'))),
        h('td', { class: 'py-2 px-2' }, h('div', { class: 'flex items-center gap-1 text-base text-gray-300' }, a, '@flyace.org')),
        h('td', { class: 'py-2 px-2 text-sm' }, r.problems.map(p => h('div', { class: 'text-red-400' }, '✗ ' + p)), r.notes.map(p => h('div', { class: 'text-yellow-400' }, p)), !r.problems.length && !r.notes.length ? h('span', { class: 'text-green-500' }, '✓ Ready') : null));
    });
    const okCount = previewRows.filter(r => !r.problems.length).length;
    const back = () => { previewRows = null; render(); if (from === 'form') showForm(); };
    return h('div', { class: 'space-y-3' },
      h('p', { class: 'text-base text-gray-400' }, `${okCount} of ${previewRows.length} ready. Rows with a ✗ will be skipped. You can change an address before creating it.`),
      h('div', { class: 'overflow-x-auto' }, h('table', { class: 'w-full' }, h('tbody', {}, body))),
      h('div', { class: 'flex gap-2' },
        h('button', { type: 'button', id: 'ea-create', class: 'neu-btn px-5 py-2.5 rounded-xl text-base font-bold ' + (okCount ? 'neon-text' : 'text-gray-500'), onclick: async () => {
          if (!okCount) { toast('Nothing is ready to create. Fix the ✗ items first.', 'error'); return; }
          const people = draft.map((p, i) => ({ ...p, address: previewRows[i].kind === 'Role' ? '' : addrInputs[i].value }));
          const r = await call({ action: 'create', people });
          if (r.error) { toast(r.error, 'error'); return; }
          banner = `${r.created} account${r.created === 1 ? '' : 's'} requested${r.skipped ? ` (${r.skipped} skipped)` : ''}. Google creates ${r.created === 1 ? 'it' : 'them'} within about 5 minutes. Each person gets a welcome email at their personal address and a temporary password by text. Press Refresh to watch the status change from "Waiting" to "Active".`;
          toast(`${r.created} requested${r.skipped ? ', ' + r.skipped + ' skipped' : ''}`, r.skipped ? 'error' : 'success');
          previewRows = null; draft = []; formOpen = false; form = { first: '', last: '', email: '', mobile: '', type: 'Staff', role: '', holderId: '' }; tab = 'accounts'; load();
        } }, okCount ? `Create ${okCount} account${okCount === 1 ? '' : 's'}` : 'Nothing to create'),
        btn(from === 'form' ? '← Back' : 'Cancel', back, 'text-gray-400')));
  }

  window.loadEmailAccounts = load;
})();
