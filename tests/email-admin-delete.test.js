/* Mocked tests for the staff Delete button (email-admin "delete" action). Nothing here touches Airtable or Google.
   Run: npm run test:server */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.AIRTABLE_PAT = 'patTEST.secret';
const S = require('../netlify/functions/lib/session');
const adminMod = require('../netlify/functions/email-admin');

const ADMIN_ID = 'recADMIN0000000001';
const admin = { id: ADMIN_ID, fields: { Email: 'pam@example.com', 'Full Name': 'Pam Admin', 'Account Type': { name: 'Administrator' } } };
const tok = S.signToken({ rec: ADMIN_ID });

const row = (n, fields) => ({ id: 'recACCT' + String(n).padStart(9, '0') + 'x'.slice(0, 0), fields: { 'Email Address': 'lee.wright@flyace.org', 'Holder Type': { name: 'Staff' }, 'Account Kind': { name: 'Personal' }, Status: { name: 'Active' }, 'Holder Name': 'Lee Wright', 'Personal Email': 'lee@gmail.com', ...fields } });
let rows = {}, writes = [];
const ok = (o) => ({ ok: true, status: 200, json: async () => o });
global.fetch = async (url, opts = {}) => {
  const u = new URL(url), method = opts.method || 'GET'; let m;
  if (u.pathname.endsWith('/tblwJ9C1BQIMGMzKx/' + ADMIN_ID)) return ok(admin);
  if ((m = u.pathname.match(/\/tbljFURQrugQGgZOE\/(rec\w+)$/))) {
    const r = rows[m[1]]; if (!r) return { ok: false, status: 404, json: async () => ({}) };
    if (method === 'PATCH') { writes.push({ table: 'accounts', id: m[1], fields: JSON.parse(opts.body).fields }); return ok(r); }
    return ok(r);
  }
  if (u.pathname.endsWith('/tblcHVVOwvXRAH64L') && method === 'POST') { writes.push({ table: 'activity', body: JSON.parse(opts.body) }); return ok({ records: [{ id: 'recLOG0000000000A' }] }); }
  return { ok: false, status: 404, json: async () => ({}) };
};
const mk = (id, fields) => { rows[id] = { id, fields: { 'Email Address': 'lee.wright@flyace.org', 'Holder Type': { name: 'Staff' }, 'Account Kind': { name: 'Personal' }, Status: { name: 'Active' }, 'Holder Name': 'Lee Wright', 'Personal Email': 'lee@gmail.com', ...fields } }; return id; };
const del = async (id, over = {}, token = tok) => {
  const r = await adminMod.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify({ action: 'delete', id, confirm: 'DELETE', ...over }) });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
test.beforeEach(() => { rows = {}; writes = []; });

test('delete: a staff personal account gets Offboard + the delete marker, and an activity row', async () => {
  const id = mk('recSTAFF000000001');
  const r = await del(id);
  assert.equal(r.status, 200);
  assert.equal(writes.length, 2);
  assert.equal(writes[0].fields['Pending Action'], 'Offboard');
  const det = JSON.parse(writes[0].fields['Action Details']);
  assert.deepEqual([det.mode, det.requestedBy], ['delete', 'pam@example.com']);
  assert.ok(writes[1].body.records[0].fields.Summary.includes('lee.wright@flyace.org'));
});

test('delete: needs the exact word DELETE', async () => {
  const id = mk('recSTAFF000000001');
  for (const confirm of ['delete', 'Delete', '', null, 'yes']) { assert.equal((await del(id, { confirm })).status, 400); }
  assert.equal(writes.length, 0);
});

test('delete: refused for board members, role addresses, accounts not created yet, and anything with a change pending', async () => {
  const cases = [
    { 'Holder Type': { name: 'Board Member' } }, { 'Account Kind': { name: 'Role' } },
    { Status: { name: 'Waiting for move' } }, { Status: { name: 'Error' } }, { 'Pending Action': { name: 'Reset password' } },
    { 'Email Address': 'lee.wright@gmail.com' },
  ];
  for (const c of cases) { writes = []; const id = mk('recSTAFF000000002', c); assert.equal((await del(id)).status, 400, JSON.stringify(c)); assert.equal(writes.length, 0); }
});

test('delete: protected addresses are never deleted, even if a staff row points at one', async () => {
  for (const a of ['pamela.harris@flyace.org', 'acestaff@flyace.org', 'admin@flyace.org', 'eaglesam@flyace.org', 'geoffrey.mckenzie@flyace.org', 'info@flyace.org', 'postmaster@flyace.org']) {
    writes = []; const id = mk('recSTAFF000000003', { 'Email Address': a });
    assert.equal((await del(id)).status, 400, a); assert.equal(writes.length, 0, a);
  }
});

test('delete: you cannot delete your own account', async () => {
  const id = mk('recSTAFF000000004', { 'Personal Email': 'PAM@example.com' });
  const r = await del(id);
  assert.equal(r.status, 400); assert.match(r.body.error, /your own/); assert.equal(writes.length, 0);
});

test('delete: not signed in, a bad token, or an unknown / made-up id changes nothing', async () => {
  const id = mk('recSTAFF000000005');
  assert.equal((await del(id, {}, 'junk')).status, 401);
  assert.equal((await del('recNOTEXISTS00000')).status, 400);
  assert.equal((await del('../x')).status, 400);
  assert.equal(writes.length, 0);
});

test('overview shape: a row being deleted is flagged so the page can show "Being deleted"', () => {
  assert.equal(typeof adminMod.evaluateDelete, 'function');
  assert.equal(adminMod.evaluateDelete({ 'Email Address': 'lee.wright@flyace.org', 'Holder Type': 'Staff', 'Account Kind': 'Personal', Status: 'Active' }, { email: 'x@y.com' }), '');
});

/* ---------- Disable / Re-enable / Reset password ---------- */
const act = async (action, id, token = tok) => {
  const r = await adminMod.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify({ action, id }) });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const accountPatch = () => writes.find((w) => w.table === 'accounts');

test('disable / re-enable / reset: each queues the right Pending Action and logs it', async () => {
  const cases = [['disable', 'Active', 'Disable'], ['reenable', 'Disabled', 'Re-enable'], ['reset', 'Active', 'Reset password'], ['resend', 'Active', 'Resend welcome']];
  for (const [action, status, pending] of cases) {
    writes = [];
    const id = mk('recSTAFF000000010', { Status: { name: status }, Mobile: '+14045550123' });
    const r = await act(action, id);
    assert.equal(r.status, 200, action);
    assert.equal(accountPatch().fields['Pending Action'], pending);
    assert.equal(writes.length, 2);
    assert.equal(writes[1].body.records[0].fields.Action, pending);
  }
});

test('disable / re-enable / reset: wrong state is refused (disabled can\'t be disabled or reset; active can\'t be re-enabled)', async () => {
  const bad = [['disable', 'Disabled'], ['reset', 'Disabled'], ['reenable', 'Active'], ['disable', 'Error'], ['reset', 'Waiting for move'], ['reenable', 'Creating']];
  for (const [action, status] of bad) {
    writes = [];
    const id = mk('recSTAFF000000011', { Status: { name: status }, Mobile: '+14045550123' });
    assert.equal((await act(action, id)).status, 400, action + ' on ' + status);
    assert.equal(writes.length, 0);
  }
});

test('reset: refused when there is no valid mobile number to text the password to, so the password is never changed blind', async () => {
  for (const Mobile of [undefined, '', '123']) {
    writes = [];
    const id = mk('recSTAFF000000012', { Mobile });
    const r = await act('reset', id);
    assert.equal(r.status, 400); assert.match(r.body.error, /mobile/i); assert.equal(writes.length, 0);
  }
});

test('disable / re-enable / reset: never on board accounts, role addresses, protected addresses or your own account', async () => {
  for (const action of ['disable', 'reenable', 'reset']) {
    const status = action === 'reenable' ? 'Disabled' : 'Active';
    const base = { Status: { name: status }, Mobile: '+14045550123' };
    const bad = [{ 'Holder Type': { name: 'Board Member' } }, { 'Account Kind': { name: 'Role' } }, { 'Email Address': 'acestaff@flyace.org' },
      { 'Email Address': 'pamela.harris@flyace.org' }, { 'Email Address': 'eaglesam@flyace.org' }, { 'Personal Email': 'pam@example.com' }, { 'Pending Action': { name: 'Offboard' } }];
    for (const extra of bad) {
      writes = [];
      const id = mk('recSTAFF000000013', { ...base, ...extra });
      assert.equal((await act(action, id)).status, 400, action + ' ' + JSON.stringify(extra));
      assert.equal(writes.length, 0);
    }
  }
});

test('disable / re-enable / reset: need an admin sign-in and a real record id', async () => {
  const id = mk('recSTAFF000000014', { Mobile: '+14045550123' });
  assert.equal((await act('reset', id, 'junk')).status, 401);
  assert.equal((await act('disable', 'recNOTEXISTS00000')).status, 400);
  assert.equal((await act('disable', '../x')).status, 400);
  assert.equal(writes.length, 0);
});

test('resend welcome: queued only for an active staff account that has a personal email; never changes anything otherwise', async () => {
  for (const status of ['Disabled', 'Error', 'Waiting for move']) {
    writes = [];
    const id = mk('recSTAFF000000020', { Status: { name: status } });
    assert.equal((await act('resend', id)).status, 400, status);
    assert.equal(writes.length, 0);
  }
  for (const v of [undefined, '', 'not-an-email']) {
    writes = [];
    const id = mk('recSTAFF000000021', { 'Personal Email': v });
    const r = await act('resend', id);
    assert.equal(r.status, 400); assert.match(r.body.error, /personal email/i); assert.equal(writes.length, 0);
  }
  writes = [];
  const board = mk('recSTAFF000000022', { 'Holder Type': { name: 'Board Member' } });
  assert.equal((await act('resend', board)).status, 400); assert.equal(writes.length, 0);
});
