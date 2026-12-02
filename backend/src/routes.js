import crypto from 'node:crypto';
import { accessFor, validateTemplate } from './permissions.js';
import { signToken, verifyToken, verifyPassword } from './auth.js';

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Lost', 'Won'];
const LEAD_TEXT_FIELDS = ['name', 'email', 'phone', 'company', 'notes'];
const CSV_COLUMNS = ['id', 'name', 'email', 'phone', 'company', 'status', 'notes', 'assigneeName'];

const ok = (body) => ({ status: 200, body });
const created = (body) => ({ status: 201, body });
const uid = (prefix) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;

const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email, isOwner: u.isOwner, templateId: u.templateId,
});

// CSV cell escaping, including a guard against spreadsheet formula injection.
function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function validateLead(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'Body must be a JSON object');
  }
  const errors = [];
  const value = {};

  for (const field of LEAD_TEXT_FIELDS) {
    if (body[field] === undefined) {
      if (!partial && field === 'name') errors.push('name is required');
      continue;
    }
    if (typeof body[field] !== 'string' || body[field].length > 200) {
      errors.push(`${field} must be text (max 200 characters)`);
    } else {
      value[field] = body[field].trim();
    }
  }
  if (value.name === '') errors.push('name cannot be empty');

  if (body.status !== undefined) {
    if (LEAD_STATUSES.includes(body.status)) value.status = body.status;
    else errors.push(`status must be one of: ${LEAD_STATUSES.join(', ')}`);
  } else if (!partial) {
    value.status = 'New';
  }

  if (errors.length) throw new ApiError(400, 'Invalid lead data', errors);
  return value;
}

export function buildApi({ db, secret }) {
  const routes = [];
  const route = (method, pattern, { auth = true, handler }) =>
    routes.push({ method, parts: pattern.split('/'), auth, handler });

  // Every authenticated request reloads the user and template from the database.
  // The org and permissions are never read from the token or the request body.
  function loadContext(headers) {
    const header = headers.authorization ?? '';
    const payload = header.startsWith('Bearer ') ? verifyToken(header.slice(7), secret) : null;
    const user = payload && db.users.find((u) => u.id === payload.sub);
    if (!user) throw new ApiError(401, 'Please log in');

    const template = user.isOwner
      ? null
      : db.templates.find((t) => t.id === user.templateId && t.orgId === user.orgId) ?? null;

    return {
      user,
      org: db.orgs.find((o) => o.id === user.orgId),
      template,
      access: accessFor(user, template),
    };
  }

  const need = (ctx, key) => {
    if (!ctx.access.permissions[key]) throw new ApiError(403, `Missing permission: ${key}`);
  };

  const requireOwner = (ctx) => {
    if (!ctx.user.isOwner) throw new ApiError(403, 'Only the organisation owner can do this');
  };

  // Tenant scope + record-level visibility. Every lead query goes through here.
  const scopedLeads = (ctx) =>
    db.leads.filter(
      (l) =>
        l.orgId === ctx.user.orgId &&
        (ctx.access.visibility === 'all' || l.assignedTo === ctx.user.id),
    );

  // Leads the user cannot see return 404, the same as leads that do not exist,
  // so their existence is not revealed.
  const findLead = (ctx, id) => {
    const lead = scopedLeads(ctx).find((l) => l.id === id);
    if (!lead) throw new ApiError(404, 'Lead not found');
    return lead;
  };

  const memberInOrg = (ctx, userId) => {
    const member = db.users.find((u) => u.id === userId && u.orgId === ctx.user.orgId);
    if (!member) throw new ApiError(400, 'Assignee must be a member of your organisation');
    return member;
  };

  const ownTemplate = (ctx, id) => {
    const template = db.templates.find((t) => t.id === id && t.orgId === ctx.user.orgId);
    if (!template) throw new ApiError(404, 'Template not found');
    return template;
  };

  const parseTemplate = (body) => {
    const result = validateTemplate(body);
    if (result.errors) throw new ApiError(400, 'Invalid template', result.errors);
    return result.value;
  };

  const templateName = (u) =>
    u.isOwner ? 'Owner' : db.templates.find((t) => t.id === u.templateId)?.name ?? 'No template';

  const present = (lead) => ({
    ...lead,
    assigneeName: db.users.find((u) => u.id === lead.assignedTo)?.name ?? '',
  });

  // ---- Auth ----
  route('POST', 'api/auth/login', {
    auth: false,
    handler: ({ body }) => {
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      const user = db.users.find((u) => u.email === email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        throw new ApiError(401, 'Invalid email or password');
      }
      return ok({ token: signToken({ sub: user.id }, secret), user: publicUser(user) });
    },
  });

  route('GET', 'api/me', {
    handler: ({ ctx }) => ok({
      user: publicUser(ctx.user),
      organisation: ctx.org,
      isOwner: ctx.user.isOwner,
      template: ctx.template ? { id: ctx.template.id, name: ctx.template.name } : null,
      visibility: ctx.access.visibility,
      permissions: ctx.access.permissions,
    }),
  });

  route('GET', 'api/members', {
    handler: ({ ctx }) => ok(
      db.users
        .filter((u) => u.orgId === ctx.user.orgId)
        .map((u) => ({ ...publicUser(u), templateName: templateName(u) })),
    ),
  });

  // ---- Permission templates (owner only) ----
  route('GET', 'api/templates', {
    handler: ({ ctx }) => {
      requireOwner(ctx);
      return ok(db.templates.filter((t) => t.orgId === ctx.user.orgId));
    },
  });

  route('POST', 'api/templates', {
    handler: ({ ctx, body }) => {
      requireOwner(ctx);
      const template = { id: uid('tpl'), orgId: ctx.user.orgId, ...parseTemplate(body) };
      db.templates.push(template);
      return created(template);
    },
  });

  route('PUT', 'api/templates/:id', {
    handler: ({ ctx, params, body }) => {
      requireOwner(ctx);
      const template = ownTemplate(ctx, params.id);
      Object.assign(template, parseTemplate(body));
      return ok(template);
    },
  });

  route('DELETE', 'api/templates/:id', {
    handler: ({ ctx, params }) => {
      requireOwner(ctx);
      const template = ownTemplate(ctx, params.id);
      const inUse = db.users.filter((u) => u.templateId === template.id).length;
      if (inUse) {
        throw new ApiError(409, `Template is assigned to ${inUse} member(s). Reassign them first.`);
      }
      db.templates.splice(db.templates.indexOf(template), 1);
      return ok({ deleted: template.id });
    },
  });

  // Only the owner can change a member's template. A junior cannot give themselves more access.
  route('PUT', 'api/members/:id/template', {
    handler: ({ ctx, params, body }) => {
      requireOwner(ctx);
      const target = db.users.find((u) => u.id === params.id && u.orgId === ctx.user.orgId);
      if (!target) throw new ApiError(404, 'Member not found');
      if (target.isOwner) throw new ApiError(400, 'Owner access cannot be changed with a template');

      const templateId = body?.templateId ?? null;
      if (templateId !== null) ownTemplate(ctx, templateId);
      target.templateId = templateId;
      return ok(publicUser(target));
    },
  });

  // ---- Leads ----
  // The literal export route is registered before /api/leads/:id so it is not
  // matched as an id.
  route('GET', 'api/leads/export.csv', {
    handler: ({ ctx }) => {
      need(ctx, 'lead.export');
      const rows = scopedLeads(ctx).map(present);
      const lines = [CSV_COLUMNS.join(',')].concat(
        rows.map((r) => CSV_COLUMNS.map((c) => csvCell(r[c])).join(',')),
      );
      return { status: 200, text: `${lines.join('\r\n')}\r\n`, type: 'text/csv; charset=utf-8', filename: 'leads.csv' };
    },
  });

  route('GET', 'api/leads', {
    handler: ({ ctx, query }) => {
      need(ctx, 'lead.view');
      const q = (query.get('q') ?? '').trim().toLowerCase();
      let rows = scopedLeads(ctx);
      if (q) {
        rows = rows.filter((l) =>
          [l.name, l.email, l.phone, l.company].some((v) => v.toLowerCase().includes(q)),
        );
      }
      return ok(rows.map(present));
    },
  });

  route('POST', 'api/leads', {
    handler: ({ ctx, body }) => {
      need(ctx, 'lead.create');
      const values = validateLead(body);
      const assignedTo = body.assignedTo ?? ctx.user.id;
      if (assignedTo !== ctx.user.id) need(ctx, 'lead.assign');
      memberInOrg(ctx, assignedTo);

      const lead = {
        id: uid('lead'),
        orgId: ctx.user.orgId,
        email: '', phone: '', company: '', notes: '',
        ...values,
        assignedTo,
        createdBy: ctx.user.id,
        createdAt: new Date().toISOString(),
      };
      db.leads.push(lead);
      return created(present(lead));
    },
  });

  route('GET', 'api/leads/:id', {
    handler: ({ ctx, params }) => {
      need(ctx, 'lead.view');
      return ok(present(findLead(ctx, params.id)));
    },
  });

  route('PUT', 'api/leads/:id', {
    handler: ({ ctx, params, body }) => {
      need(ctx, 'lead.edit');
      const lead = findLead(ctx, params.id);
      Object.assign(lead, validateLead(body, { partial: true }));
      return ok(present(lead));
    },
  });

  route('DELETE', 'api/leads/:id', {
    handler: ({ ctx, params }) => {
      need(ctx, 'lead.delete');
      const lead = findLead(ctx, params.id);
      db.leads.splice(db.leads.indexOf(lead), 1);
      return ok({ deleted: lead.id });
    },
  });

  route('POST', 'api/leads/:id/assign', {
    handler: ({ ctx, params, body }) => {
      need(ctx, 'lead.assign');
      const lead = findLead(ctx, params.id);
      const target = memberInOrg(ctx, body?.userId);
      lead.assignedTo = target.id;
      return ok(present(lead));
    },
  });

  async function dispatch({ method, pathname, query, headers, body }) {
    const segments = pathname.replace(/^\/+|\/+$/g, '').split('/');

    for (const r of routes) {
      if (r.method !== method || r.parts.length !== segments.length) continue;

      const params = {};
      let matched = true;
      r.parts.forEach((part, i) => {
        if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(segments[i]);
        else if (part !== segments[i]) matched = false;
      });
      if (!matched) continue;

      const ctx = r.auth ? loadContext(headers) : null;
      return r.handler({ ctx, params, query, body });
    }
    throw new ApiError(404, 'Not found');
  }

  return { dispatch };
}
