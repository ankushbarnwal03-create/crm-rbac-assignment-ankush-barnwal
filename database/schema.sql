-- LeadZam CRM Roles & Permissions: PostgreSQL schema
-- Target: PostgreSQL 14+
-- Note: the running demo uses an in-memory store that mirrors this schema.
-- Wiring a pg-based repository to this file is the next step (see README).

CREATE TABLE IF NOT EXISTS organizations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A reusable permission set. Each organisation defines its own templates.
-- Permissions are stored as one boolean per key. Adding a new permission
-- means adding a column or a key in the app, not a new role.
CREATE TABLE IF NOT EXISTS permission_templates (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  visibility   TEXT NOT NULL CHECK (visibility IN ('assigned', 'all')),
  permissions  JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, name),
  -- Only known permission keys are allowed, and each known key must hold a boolean.
  -- Removing the known keys must leave an empty object, which rules out unknown keys.
  CONSTRAINT permissions_known_keys CHECK (
    jsonb_typeof(permissions) = 'object'
    AND (permissions - ARRAY['lead.view','lead.create','lead.edit','lead.delete',
                             'lead.export','lead.assign']::text[]) = '{}'::jsonb
    AND (permissions->'lead.view')   IS NULL OR jsonb_typeof(permissions->'lead.view')   = 'boolean'
    AND (permissions->'lead.create') IS NULL OR jsonb_typeof(permissions->'lead.create') = 'boolean'
    AND (permissions->'lead.edit')   IS NULL OR jsonb_typeof(permissions->'lead.edit')   = 'boolean'
    AND (permissions->'lead.delete') IS NULL OR jsonb_typeof(permissions->'lead.delete') = 'boolean'
    AND (permissions->'lead.export') IS NULL OR jsonb_typeof(permissions->'lead.export') = 'boolean'
    AND (permissions->'lead.assign') IS NULL OR jsonb_typeof(permissions->'lead.assign') = 'boolean'
  )
);

CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  is_owner       BOOLEAN NOT NULL DEFAULT FALSE,
  -- Deleting a template that is still in use is blocked here (RESTRICT) and by the API (409).
  template_id    TEXT REFERENCES permission_templates(id) ON DELETE RESTRICT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Owners have full access by rule, so they never carry a template.
  CHECK (NOT is_owner OR template_id IS NULL)
);
CREATE INDEX IF NOT EXISTS users_org_idx ON users(org_id);

CREATE TABLE IF NOT EXISTS leads (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  email        TEXT NOT NULL DEFAULT '',
  phone        TEXT NOT NULL DEFAULT '',
  company      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'New'
               CHECK (status IN ('New', 'Contacted', 'Qualified', 'Lost', 'Won')),
  notes        TEXT NOT NULL DEFAULT '',
  -- Record-level access uses this column. A lead always belongs to one org.
  assigned_to  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Every lead query filters by org_id first, so index it together with assigned_to.
CREATE INDEX IF NOT EXISTS leads_org_idx ON leads(org_id);
CREATE INDEX IF NOT EXISTS leads_org_assignee_idx ON leads(org_id, assigned_to);

-- Enforcement pattern used by the app (every query, no exceptions):
--   visibility = 'all'      -> WHERE org_id = $org
--   visibility = 'assigned' -> WHERE org_id = $org AND assigned_to = $user
-- org_id and user_id come from the verified token + database, never from the request body.
