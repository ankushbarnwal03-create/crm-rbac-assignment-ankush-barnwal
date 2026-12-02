# CRM Roles & Permission Management System

A multi-tenant CRM where each organisation defines its own **permission templates**
(for example Junior Caller, Senior Caller, Manager, or any custom set), assigns them to
team members, and sees its leads according to a visibility rule. Nothing is hardcoded to
a fixed role list, and all access checks run on the backend.

## Quick start

Requirements: Node.js 20 or newer. No database server is needed for the demo.

```bash
cd backend
npm test        # 31 API tests, including security checks
npm start       # http://localhost:4000
```

Open http://localhost:4000 and log in with one of the demo accounts below.
Optional: `cp .env.example backend/.env` and change `JWT_SECRET` (the demo has a default for local use).

### Demo accounts (password for all: `Demo@1234`)

| Organisation | Email | Role | Template | Lead visibility |
|---|---|---|---|---|
| Acme Realty | owner@acme.test | Owner | Full access | All |
| Acme Realty | junior@acme.test | Junior Caller | Junior Caller | Assigned only |
| Acme Realty | senior@acme.test | Senior Caller | Senior Caller | Assigned only |
| Acme Realty | manager@acme.test | Manager | Manager | All |
| Bharat Solar Leads | owner@bharat.test | Owner | Full access | All (own org only) |
| Bharat Solar Leads | rep@bharat.test | Field Rep | Field Rep | Assigned only |

## What it does

- **Multi-tenancy.** Each organisation has an owner and members. Every query is scoped to the
  caller's organisation, and a lead from another organisation returns 404.
- **Configurable permission templates.** The owner creates, edits and deletes templates.
  Each template has six permission flags and a lead visibility setting (`assigned` or `all`).
  Templates are not hardcoded and can be anything the owner needs.
- **Template assignment.** The owner assigns a template to each member. Changes to a template
  apply on the member's next request, without re-login. The demo shows this: edit a template
  and the same token's access changes immediately.
- **Lead module.** Search, create, edit, delete, reassign to team members, and CSV export.
  Each action is checked against the caller's permissions.
- **Record-level access.** `assigned` users see only leads whose `assignedTo` is them.
  `all` users see every lead in their organisation.

### Permission keys

| Key | Meaning |
|---|---|
| `lead.view` | See leads (list, search, detail) |
| `lead.create` | Create leads |
| `lead.edit` | Edit lead fields |
| `lead.delete` | Delete leads |
| `lead.export` | Export leads as CSV |
| `lead.assign` | Reassign leads to other members (also needed to create a lead for someone else) |

Visibility is a separate setting on the template: `assigned` or `all`.

## How security is enforced

Frontend hiding is only a convenience. The backend checks every request:

1. **Identity.** The login token holds only the user id, signed with HMAC-SHA256 and given an
   expiry. Each request reloads the user from the database, so the organisation and the
   template are never taken from the token or the request body.
2. **Tenant isolation.** Every lead query starts with `org_id = caller.org`. Template and member
   lookups also check the organisation. Cross-organisation ids return 404.
3. **Permission checks.** Each route calls `need(ctx, 'lead.delete')` or similar before doing
   anything. A missing permission returns 403.
4. **Record visibility.** `findLead()` applies the visibility rule. A lead the user cannot see
   returns 404, the same as a lead that does not exist, so its existence is not revealed.
5. **No self-escalation.** Only the owner can create or edit templates or change a member's
   template (403 otherwise). The owner's own access cannot be changed through a template (400).
   Templates accept only the six known keys with boolean values, so typos and unknown
   permissions are rejected instead of silently stored.
6. **CSV injection.** Cells starting with `=`, `+`, `-` or `@` get a leading apostrophe.

The test file `backend/test/api.test.js` covers these cases. Examples: a junior tries to delete
(403), a junior requests another rep's lead by id (404), a junior tries to give themselves a
template (403), a template change takes effect with the same token, and a token with a forged
payload is rejected.

## API overview

| Method | Path | Permission |
|---|---|---|
| POST | `/api/auth/login` | none |
| GET | `/api/me` | any logged-in user |
| GET | `/api/members` | any member (same organisation) |
| PUT | `/api/members/:id/template` | owner |
| GET / POST | `/api/templates` | owner |
| PUT / DELETE | `/api/templates/:id` | owner (delete is blocked with 409 while in use) |
| GET | `/api/leads?q=` | `lead.view` (+ visibility) |
| POST | `/api/leads` | `lead.create` (`lead.assign` to set another assignee) |
| GET | `/api/leads/:id` | `lead.view` (+ visibility) |
| PUT | `/api/leads/:id` | `lead.edit` (+ visibility) |
| DELETE | `/api/leads/:id` | `lead.delete` (+ visibility) |
| POST | `/api/leads/:id/assign` | `lead.assign` (+ visibility) |
| GET | `/api/leads/export.csv` | `lead.export` (+ visibility) |

Status codes: 401 not logged in, 403 missing permission, 404 not found or not visible,
400 invalid input (with a `details` list), 409 conflict.

## Project layout

```
backend/
  src/permissions.js   permission keys, template validation, access resolution
  src/routes.js        all API routes and the enforcement rules
  src/auth.js          scrypt password hashing, HMAC tokens
  src/store.js         in-memory data + dummy seed (mirrors schema.sql)
  src/server.js        HTTP server and static file serving
  src/index.js         entry point
  test/api.test.js     API and security tests (node:test, no dependencies)
frontend/
  index.html, app.js, styles.css   the UI (plain JS, no build step)
database/
  schema.sql           PostgreSQL schema with constraints (validated against PostgreSQL 16)
```

## Design decisions

- **Permissions as data, not roles.** A template is a row with a JSON map of permission keys.
  A new organisation needs a new row, not a deploy. The alternative was a fixed enum of roles,
  which the brief rules out.
- **Permissions are loaded per request.** Caching them would be faster, but a cached permission
  could outlive a template change, and the brief requires changes to apply on the next request.
  Loading the user and template is one lookup by primary key, so the cost is small.
- **Visibility lives in the query, not in the UI.** `scopedLeads()` is the one place that builds
  the lead list. Every read and write goes through it, so there is one rule to audit.
- **404 instead of 403 for invisible leads.** Returning 403 would confirm that the lead exists.
- **Plain Node HTTP, no framework.** The sandbox had no network access for installing packages,
  and the whole API is about 300 lines with no dependencies. A framework like Express or Fastify
  would be a reasonable swap if the project grows.
- **Scrypt and HMAC from `node:crypto`.** No bcrypt or JWT library was needed.

## Research notes

These come from general knowledge of how these platforms work. Check the current documentation
before relying on any detail.

- **Salesforce** separates *profiles* (baseline object and field access per user type),
  *permission sets* (extra permissions added on top), a *role hierarchy* (managers see their
  reports' records) and *organisation-wide defaults* for record visibility. The combination
  inspired the split between permission flags and the visibility setting here.
- **Zoho CRM** uses profiles and roles, with a *hierarchy* and *sharing rules* that control which
  records a user can see.
- **HubSpot** and **Pipedrive** use team-level and seat-level permissions with restrictions on
  who can see records, and they generally expose these as settings in the product.
- **RBAC** gives permissions to roles and roles to users. **ABAC** adds attributes such as
  ownership to the decision. The `assigned` / `all` visibility here is a small attribute-based
  rule on top of RBAC-style permission flags.
- **Multi-tenancy** here is a shared database with an `org_id` column on every row. The alternatives
  are one database per tenant or one schema per tenant. The shared approach is simpler and fits
  this scope, but the `org_id` filter has to be correct everywhere, which is why the tests cover
  cross-organisation access.

## Known limitations

- **In-memory data.** The running app uses an in-memory store with the same shape as
  `database/schema.sql`. Data resets when the server restarts. The schema itself was applied and
  its constraints tested against a live PostgreSQL 16 instance. A `pg`-based repository is the
  next step: replace the functions in `store.js` and `routes.js` that touch `db`, with no change
  to the API.
- **Frontend framework.** The brief prefers React. The sandbox could not install packages, so the
  frontend is plain HTML and JavaScript with no build step. Porting the screens to React with
  TypeScript would be a contained task, since the screens only call the API.
- **Field-level permissions** (hiding phone or email) and **additional visibility options**
  (for example team-based) are not implemented. The permission keys and the visibility setting
  are designed so they can be added as new columns or new values.
- **No registration or invitations.** Demo accounts only, as the brief allows.
- **Passwords** are not changeable from the UI.
