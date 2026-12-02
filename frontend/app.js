// Plain JS frontend (no build step). The UI hides buttons the user cannot use,
// but this is only a convenience. The backend enforces every rule again.

const PERMS = [
  ['lead.view', 'View leads'],
  ['lead.create', 'Create leads'],
  ['lead.edit', 'Edit leads'],
  ['lead.delete', 'Delete leads'],
  ['lead.export', 'Export leads (CSV)'],
  ['lead.assign', 'Assign leads to others'],
];
const STATUSES = ['New', 'Contacted', 'Qualified', 'Lost', 'Won'];

const state = {
  token: sessionStorage.getItem('crm_token'),
  me: null,
  view: 'leads',
  search: '',
  editingLead: null,      // null | 'new' | lead id
  editingTemplate: null,  // null | 'new' | template id
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel) => document.querySelector(sel);

let flashTimer;
function flash(msg) {
  const el = $('#flash');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.remove('show'), 3000);
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && state.token) logout();
    const detail = Array.isArray(data?.details) ? `: ${data.details.join('; ')}` : '';
    throw new Error((data?.error ?? `Request failed (${res.status})`) + detail);
  }
  return data;
}

function logout() {
  state.token = null;
  state.me = null;
  sessionStorage.removeItem('crm_token');
  render();
}

function renderLogin() {
  $('#app').innerHTML = `
    <form class="login" data-form="login">
      <h2>LeadZam CRM</h2>
      <label>Email <input name="email" type="email" required value="owner@acme.test"></label>
      <label>Password <input name="password" type="password" required value="Demo@1234"></label>
      <button type="submit">Log in</button>
      <div class="error" id="login-error"></div>
      <p class="muted">Demo accounts are listed in README.md.</p>
    </form>`;
}

async function render() {
  if (!state.token) return renderLogin();
  if (!state.me) {
    try { state.me = await api('GET', '/api/me'); } catch { return logout(); }
  }
  const { me } = state;
  const tabs = [['leads', 'Leads']];
  if (me.isOwner) tabs.push(['members', 'Members'], ['templates', 'Permission templates']);

  $('#app').innerHTML = `
    <header>
      <h1>${esc(me.organisation.name)}</h1>
      <span class="who">${esc(me.user.name)} &middot; ${esc(me.isOwner ? 'Owner' : me.template?.name ?? 'No template')}
        &middot; sees: ${me.visibility === 'all' ? 'all leads' : 'assigned leads'}</span>
      <nav>${tabs.map(([id, label]) =>
        `<button data-action="nav" data-view="${id}" class="${state.view === id ? 'active' : ''}">${label}</button>`).join('')}
        <button data-action="logout">Log out</button></nav>
    </header>
    <main id="view"></main>`;

  const views = { leads: viewLeads, members: viewMembers, templates: viewTemplates };
  try {
    await (views[state.view] ?? viewLeads)();
  } catch (err) {
    $('#view').innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

// ---------- Leads ----------
async function viewLeads() {
  const p = state.me.permissions;
  const [leads, members] = await Promise.all([
    api('GET', `/api/leads?q=${encodeURIComponent(state.search)}`),
    api('GET', '/api/members'),
  ]);
  state.members = members;

  const editing = state.editingLead;
  const current = editing && editing !== 'new' ? leads.find((l) => l.id === editing) : null;

  const editor = editing && (editing === 'new' || current) ? `
    <form class="panel" data-form="lead" data-id="${editing === 'new' ? '' : esc(editing)}">
      <h3>${editing === 'new' ? 'New lead' : 'Edit lead'}</h3>
      <label>Name <input name="name" required value="${esc(current?.name)}"></label>
      <label>Company <input name="company" value="${esc(current?.company)}"></label>
      <label>Email <input name="email" value="${esc(current?.email)}"></label>
      <label>Phone <input name="phone" value="${esc(current?.phone)}"></label>
      <label>Status <select name="status">${STATUSES.map((s) =>
        `<option ${s === (current?.status ?? 'New') ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <label class="full">Notes <textarea name="notes" rows="2">${esc(current?.notes)}</textarea></label>
      <div class="actions full">
        <button type="submit">Save</button>
        <button type="button" class="secondary" data-action="cancelLead">Cancel</button>
      </div>
    </form>` : '';

  const rows = leads.map((l) => `
    <tr>
      <td>${esc(l.name)}</td>
      <td>${esc(l.company)}</td>
      <td>${esc(l.phone)}</td>
      <td>${esc(l.status)}</td>
      <td>${p['lead.assign']
        ? `<select data-change="assign" data-id="${esc(l.id)}">${members.map((m) =>
            `<option value="${esc(m.id)}" ${m.id === l.assignedTo ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`
        : esc(l.assigneeName)}</td>
      <td class="actions">
        ${p['lead.edit'] ? `<button class="secondary" data-action="editLead" data-id="${esc(l.id)}">Edit</button>` : ''}
        ${p['lead.delete'] ? `<button class="danger" data-action="deleteLead" data-id="${esc(l.id)}">Delete</button>` : ''}
      </td>
    </tr>`).join('');

  $('#view').innerHTML = `
    <h2>Leads</h2>
    <form class="toolbar" data-form="search">
      <input name="q" placeholder="Search name, company, email or phone" value="${esc(state.search)}">
      <button type="submit" class="secondary">Search</button>
      ${p['lead.create'] ? '<button type="button" data-action="newLead">New lead</button>' : ''}
      ${p['lead.export'] ? '<button type="button" class="secondary" data-action="exportCsv">Export CSV</button>' : ''}
    </form>
    ${editor}
    ${leads.length ? `
    <table>
      <thead><tr><th>Name</th><th>Company</th><th>Phone</th><th>Status</th><th>Assigned to</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>` : '<p class="muted">No leads visible to you.</p>'}`;
}

// ---------- Members ----------
async function viewMembers() {
  const [members, templates] = await Promise.all([api('GET', '/api/members'), api('GET', '/api/templates')]);
  $('#view').innerHTML = `
    <h2>Members</h2>
    <p class="muted">Assign a permission template to each member. Changes apply on their next request.</p>
    <table>
      <thead><tr><th>Name</th><th>Email</th><th>Template</th></tr></thead>
      <tbody>${members.map((m) => `
        <tr>
          <td>${esc(m.name)}</td>
          <td>${esc(m.email)}</td>
          <td>${m.isOwner
            ? '<span class="muted">Owner (full access)</span>'
            : `<select data-change="memberTemplate" data-id="${esc(m.id)}">
                <option value="">No template</option>
                ${templates.map((t) => `<option value="${esc(t.id)}" ${t.id === m.templateId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
               </select>`}</td>
        </tr>`).join('')}</tbody>
    </table>`;
}

// ---------- Permission templates ----------
async function viewTemplates() {
  const templates = await api('GET', '/api/templates');
  const editingId = state.editingTemplate;
  const tpl = editingId && editingId !== 'new' ? templates.find((t) => t.id === editingId) : null;

  const editor = editingId ? `
    <form class="panel" data-form="template" data-id="${editingId === 'new' ? '' : esc(editingId)}">
      <h3>${tpl ? `Edit template: ${esc(tpl.name)}` : 'New permission template'}</h3>
      <label>Name <input name="name" required maxlength="60" value="${esc(tpl?.name)}"></label>
      <label>Lead visibility <select name="visibility">
        <option value="assigned" ${tpl?.visibility !== 'all' ? 'selected' : ''}>Assigned leads only</option>
        <option value="all" ${tpl?.visibility === 'all' ? 'selected' : ''}>All organisation leads</option>
      </select></label>
      <div class="full">${PERMS.map(([key, label]) => `
        <label class="check"><input type="checkbox" name="${key}" ${tpl?.permissions[key] ? 'checked' : ''}> ${label}</label>`).join('')}
      </div>
      <div class="actions full">
        <button type="submit">Save template</button>
        <button type="button" class="secondary" data-action="cancelTemplate">Cancel</button>
      </div>
    </form>` : '';

  $('#view').innerHTML = `
    <h2>Permission templates</h2>
    <div class="toolbar"><button data-action="newTemplate">New template</button></div>
    ${editor}
    <table>
      <thead><tr><th>Template</th><th>Lead visibility</th><th>Permissions</th><th></th></tr></thead>
      <tbody>${templates.map((t) => `
        <tr>
          <td>${esc(t.name)}</td>
          <td>${t.visibility === 'all' ? 'All leads' : 'Assigned only'}</td>
          <td class="muted">${PERMS.filter(([k]) => t.permissions[k]).map(([, l]) => l).join(', ') || 'None'}</td>
          <td class="actions">
            <button class="secondary" data-action="editTemplate" data-id="${esc(t.id)}">Edit</button>
            <button class="danger" data-action="deleteTemplate" data-id="${esc(t.id)}">Delete</button>
          </td>
        </tr>`).join('')}</tbody>
    </table>`;
}

// ---------- Event handling ----------
const actions = {
  nav: (el) => { state.view = el.dataset.view; state.editingLead = state.editingTemplate = null; render(); },
  logout: () => logout(),
  newLead: () => { state.editingLead = 'new'; render(); },
  editLead: (el) => { state.editingLead = el.dataset.id; render(); },
  cancelLead: () => { state.editingLead = null; render(); },
  deleteLead: async (el) => {
    if (!confirm('Delete this lead?')) return;
    await api('DELETE', `/api/leads/${el.dataset.id}`);
    flash('Lead deleted');
    render();
  },
  exportCsv: async () => {
    const res = await fetch('/api/leads/export.csv', { headers: { Authorization: `Bearer ${state.token}` } });
    if (!res.ok) throw new Error((await res.json()).error);
    const url = URL.createObjectURL(await res.blob());
    Object.assign(document.createElement('a'), { href: url, download: 'leads.csv' }).click();
    URL.revokeObjectURL(url);
  },
  newTemplate: () => { state.editingTemplate = 'new'; render(); },
  editTemplate: (el) => { state.editingTemplate = el.dataset.id; render(); },
  cancelTemplate: () => { state.editingTemplate = null; render(); },
  deleteTemplate: async (el) => {
    if (!confirm('Delete this template?')) return;
    await api('DELETE', `/api/templates/${el.dataset.id}`);
    flash('Template deleted');
    render();
  },
};

const forms = {
  login: async (f) => {
    const data = Object.fromEntries(new FormData(f));
    try {
      const res = await api('POST', '/api/auth/login', data);
      state.token = res.token;
      sessionStorage.setItem('crm_token', res.token);
      state.me = null;
      state.view = 'leads';
      render();
    } catch (err) {
      $('#login-error').textContent = err.message;
    }
  },
  search: async (f) => {
    state.search = new FormData(f).get('q') ?? '';
    render();
  },
  lead: async (f) => {
    const data = Object.fromEntries(new FormData(f));
    if (f.dataset.id) await api('PUT', `/api/leads/${f.dataset.id}`, data);
    else await api('POST', '/api/leads', data);
    state.editingLead = null;
    flash('Lead saved');
    render();
  },
  template: async (f) => {
    const fd = new FormData(f);
    const body = {
      name: fd.get('name'),
      visibility: fd.get('visibility'),
      permissions: Object.fromEntries(PERMS.map(([key]) => [key, fd.get(key) === 'on'])),
    };
    if (f.dataset.id) await api('PUT', `/api/templates/${f.dataset.id}`, body);
    else await api('POST', '/api/templates', body);
    state.editingTemplate = null;
    flash('Template saved');
    render();
  },
};

const changes = {
  assign: async (el) => {
    await api('POST', `/api/leads/${el.dataset.id}/assign`, { userId: el.value });
    flash('Lead reassigned');
    render();
  },
  memberTemplate: async (el) => {
    await api('PUT', `/api/members/${el.dataset.id}/template`, { templateId: el.value || null });
    flash('Template updated');
  },
};

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  try { await actions[el.dataset.action](el); } catch (err) { flash(err.message); }
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!forms[f.dataset.form]) return;
  try { await forms[f.dataset.form](f); } catch (err) { flash(err.message); }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (!changes[el.dataset.change]) return;
  try { await changes[el.dataset.change](el); } catch (err) { flash(err.message); render(); }
});

render();
