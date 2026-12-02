import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { createStore, DEMO_PASSWORD } from '../src/store.js';

// Each test gets a fresh store so tests do not affect each other.
let server;
let base;
let db;

before(() => {});

beforeEach(async () => {
  if (server) await new Promise((r) => server.close(r));
  db = createStore();
  server = createServer({ db, secret: 'test-secret' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server && new Promise((r) => server.close(r)));

async function call(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, body: json, text, headers: res.headers };
}

async function login(email) {
  const r = await call('POST', '/api/auth/login', { body: { email, password: DEMO_PASSWORD } });
  assert.equal(r.status, 200, `login failed for ${email}`);
  return r.body.token;
}

// ---- Authentication ----

test('requests without a token are rejected', async () => {
  const r = await call('GET', '/api/leads');
  assert.equal(r.status, 401);
});

test('wrong password is rejected with the same message as unknown email', async () => {
  const wrong = await call('POST', '/api/auth/login', { body: { email: 'junior@acme.test', password: 'nope' } });
  const unknown = await call('POST', '/api/auth/login', { body: { email: 'ghost@acme.test', password: 'nope' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.body.error, unknown.body.error);
});

test('a tampered token is rejected', async () => {
  const token = await login('junior@acme.test');
  const [body, sig] = token.split('.');
  // Change the payload but keep the old signature.
  const forged = Buffer.from(JSON.stringify({ sub: 'u_owner_acme', exp: 9999999999 })).toString('base64url');
  const r = await call('GET', '/api/me', { token: `${forged}.${sig}` });
  assert.equal(r.status, 401);
  assert.notEqual(body, forged);
});

// ---- Tenant isolation ----

test('an organisation only sees its own leads', async () => {
  const token = await login('owner@bharat.test');
  const r = await call('GET', '/api/leads', { token });
  assert.equal(r.status, 200);
  assert.ok(r.body.every((l) => l.orgId === 'org_bharat'));
  assert.ok(!r.text.includes('Ananya Rao'), 'Acme lead leaked to Bharat');
});

test('a lead from another organisation returns 404 by id', async () => {
  const token = await login('owner@bharat.test');
  const r = await call('GET', '/api/leads/l_acme_1', { token });
  assert.equal(r.status, 404);
});

test('an owner cannot change a member of another organisation', async () => {
  const token = await login('owner@bharat.test');
  const r = await call('PUT', '/api/members/u_junior_acme/template', { token, body: { templateId: null } });
  assert.equal(r.status, 404);
});

test('an owner cannot attach another organisation\'s template', async () => {
  const token = await login('owner@acme.test');
  const r = await call('PUT', '/api/members/u_junior_acme/template', { token, body: { templateId: 'tpl_rep' } });
  assert.equal(r.status, 404);
});

// ---- Record-level visibility ----

test('junior caller sees only leads assigned to them', async () => {
  const token = await login('junior@acme.test');
  const r = await call('GET', '/api/leads', { token });
  assert.equal(r.status, 200);
  assert.equal(r.body.length, 2);
  assert.ok(r.body.every((l) => l.assignedTo === 'u_junior_acme'));
});

test('junior caller gets 404 for another rep\'s lead, not 403', async () => {
  const token = await login('junior@acme.test');
  const r = await call('GET', '/api/leads/l_acme_3', { token });
  assert.equal(r.status, 404);
});

test('manager sees every lead in the organisation', async () => {
  const token = await login('manager@acme.test');
  const r = await call('GET', '/api/leads', { token });
  assert.equal(r.body.length, 6);
});

test('search respects visibility', async () => {
  const token = await login('junior@acme.test');
  const r = await call('GET', '/api/leads?q=kapoor', { token });
  assert.equal(r.body.length, 0, 'junior found a lead that is not assigned to them');
});

// ---- Permission enforcement on the backend ----

test('junior caller cannot delete, even a lead assigned to them', async () => {
  const token = await login('junior@acme.test');
  const r = await call('DELETE', '/api/leads/l_acme_1', { token });
  assert.equal(r.status, 403);
  assert.ok(db.leads.some((l) => l.id === 'l_acme_1'));
});

test('junior caller cannot export CSV', async () => {
  const token = await login('junior@acme.test');
  const r = await call('GET', '/api/leads/export.csv', { token });
  assert.equal(r.status, 403);
});

test('junior caller cannot create leads (direct API call)', async () => {
  const token = await login('junior@acme.test');
  const r = await call('POST', '/api/leads', { token, body: { name: 'Hacker' } });
  assert.equal(r.status, 403);
});

test('junior caller cannot assign their lead to someone else', async () => {
  const token = await login('junior@acme.test');
  const r = await call('POST', '/api/leads/l_acme_1/assign', { token, body: { userId: 'u_owner_acme' } });
  assert.equal(r.status, 403);
});

test('senior caller can create a lead but not assign it to someone else', async () => {
  const token = await login('senior@acme.test');
  const self = await call('POST', '/api/leads', { token, body: { name: 'New Self' } });
  assert.equal(self.status, 201);
  assert.equal(self.body.assignedTo, 'u_senior_acme');

  const other = await call('POST', '/api/leads', { token, body: { name: 'For Junior', assignedTo: 'u_junior_acme' } });
  assert.equal(other.status, 403);
});

test('manager can export CSV and it only contains visible rows', async () => {
  const token = await login('manager@acme.test');
  const r = await call('GET', '/api/leads/export.csv', { token });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.equal(r.text.trim().split('\r\n').length, 7, 'header + 6 leads');
});

test('CSV guards against spreadsheet formula injection', async () => {
  const token = await login('manager@acme.test');
  await call('POST', '/api/leads', { token, body: { name: '=HYPERLINK("http://x")', company: 'a,b' } });
  const r = await call('GET', '/api/leads/export.csv', { token });
  assert.ok(r.text.includes(`'=HYPERLINK`), 'formula was not neutralised');
  assert.ok(r.text.includes('"a,b"'), 'comma was not quoted');
});

test('manager can reassign a lead and the new assignee sees it', async () => {
  const manager = await login('manager@acme.test');
  const r = await call('POST', '/api/leads/l_acme_5/assign', { token: manager, body: { userId: 'u_junior_acme' } });
  assert.equal(r.status, 200);

  const junior = await login('junior@acme.test');
  const seen = await call('GET', '/api/leads/l_acme_5', { token: junior });
  assert.equal(seen.status, 200);
});

test('assignment target must belong to the same organisation', async () => {
  const token = await login('manager@acme.test');
  const r = await call('POST', '/api/leads/l_acme_5/assign', { token, body: { userId: 'u_rep_bharat' } });
  assert.equal(r.status, 400);
});

// ---- Template management and privilege escalation ----

test('junior caller cannot edit their own template', async () => {
  const token = await login('junior@acme.test');
  const r = await call('PUT', '/api/templates/tpl_junior', {
    token,
    body: { name: 'Junior', visibility: 'all', permissions: { 'lead.delete': true } },
  });
  assert.equal(r.status, 403);
});

test('junior caller cannot assign a template to themselves', async () => {
  const token = await login('junior@acme.test');
  const r = await call('PUT', '/api/members/u_junior_acme/template', { token, body: { templateId: 'tpl_manager' } });
  assert.equal(r.status, 403);
  assert.equal(db.users.find((u) => u.id === 'u_junior_acme').templateId, 'tpl_junior');
});

test('junior caller cannot list templates', async () => {
  const token = await login('junior@acme.test');
  const r = await call('GET', '/api/templates', { token });
  assert.equal(r.status, 403);
});

test('owner cannot change their own access through a template', async () => {
  const token = await login('owner@acme.test');
  const r = await call('PUT', '/api/members/u_owner_acme/template', { token, body: { templateId: 'tpl_junior' } });
  assert.equal(r.status, 400);
});

test('a template change applies on the next request without re-login', async () => {
  const owner = await login('owner@acme.test');
  const junior = await login('junior@acme.test');

  const before = await call('DELETE', '/api/leads/l_acme_2', { token: junior });
  assert.equal(before.status, 403);

  const edit = await call('PUT', '/api/templates/tpl_junior', {
    token: owner,
    body: {
      name: 'Junior Caller', visibility: 'assigned',
      permissions: { 'lead.view': true, 'lead.edit': true, 'lead.delete': true },
    },
  });
  assert.equal(edit.status, 200);

  const after = await call('DELETE', '/api/leads/l_acme_2', { token: junior });
  assert.equal(after.status, 200, 'junior should be able to delete now, with the same token');
});

test('owner creates a custom template and assigns it to a member', async () => {
  const owner = await login('owner@acme.test');
  const created = await call('POST', '/api/templates', {
    token: owner,
    body: {
      name: 'Trainee', visibility: 'assigned',
      permissions: { 'lead.view': true, 'lead.edit': false },
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.permissions['lead.create'], false, 'unspecified keys default to false');

  const assign = await call('PUT', '/api/members/u_senior_acme/template', { token: owner, body: { templateId: created.body.id } });
  assert.equal(assign.status, 200);

  const senior = await login('senior@acme.test');
  const create = await call('POST', '/api/leads', { token: senior, body: { name: 'Blocked' } });
  assert.equal(create.status, 403, 'trainee template has no create permission');
});

test('template validation rejects unknown permissions and bad visibility', async () => {
  const owner = await login('owner@acme.test');
  const unknownKey = await call('POST', '/api/templates', {
    token: owner, body: { name: 'X', visibility: 'all', permissions: { 'admin.everything': true } },
  });
  assert.equal(unknownKey.status, 400);

  const badVisibility = await call('POST', '/api/templates', {
    token: owner, body: { name: 'X', visibility: 'world', permissions: {} },
  });
  assert.equal(badVisibility.status, 400);
});

test('a template in use cannot be deleted', async () => {
  const owner = await login('owner@acme.test');
  const r = await call('DELETE', '/api/templates/tpl_junior', { token: owner });
  assert.equal(r.status, 409);
});

// ---- Lead CRUD basics ----

test('owner can create, edit and delete a lead', async () => {
  const owner = await login('owner@acme.test');
  const created = await call('POST', '/api/leads', { token: owner, body: { name: 'Test Lead', company: 'Test Co' } });
  assert.equal(created.status, 201);

  const edited = await call('PUT', `/api/leads/${created.body.id}`, { token: owner, body: { status: 'Won' } });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.status, 'Won');

  const deleted = await call('DELETE', `/api/leads/${created.body.id}`, { token: owner });
  assert.equal(deleted.status, 200);
});

test('invalid lead data is rejected with details', async () => {
  const owner = await login('owner@acme.test');
  const r = await call('POST', '/api/leads', { token: owner, body: { name: '', status: 'Maybe' } });
  assert.equal(r.status, 400);
  assert.ok(r.body.details.length >= 2);
});

test('unknown routes return 404', async () => {
  const r = await call('GET', '/api/does-not-exist');
  assert.equal(r.status, 404);
});
