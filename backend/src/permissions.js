// Permission keys are the only vocabulary the system understands.
// Templates store a true/false value per key, so organisations can build their own
// roles without any code change. Unknown keys are rejected on write.
export const PERMISSION_KEYS = Object.freeze([
  'lead.view',
  'lead.create',
  'lead.edit',
  'lead.delete',
  'lead.export',
  'lead.assign',
]);

export const VISIBILITY_OPTIONS = Object.freeze(['assigned', 'all']);

const allowAll = () => Object.fromEntries(PERMISSION_KEYS.map((k) => [k, true]));
const denyAll = () => Object.fromEntries(PERMISSION_KEYS.map((k) => [k, false]));

// Resolves what a user can do right now. Called on every request with fresh data
// from the database, so template edits apply to the next request without re-login.
export function accessFor(user, template) {
  if (user.isOwner) return { permissions: allowAll(), visibility: 'all' };
  if (!template) return { permissions: denyAll(), visibility: 'assigned' };
  return {
    permissions: Object.fromEntries(
      PERMISSION_KEYS.map((k) => [k, template.permissions[k] === true]),
    ),
    visibility: template.visibility,
  };
}

// Validates a template payload. Only known keys with boolean values are accepted,
// so a template can never carry a permission the server does not check.
export function validateTemplate(body) {
  const errors = [];
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 60) errors.push('name is required (max 60 characters)');

  const perms = body?.permissions;
  if (!perms || typeof perms !== 'object' || Array.isArray(perms)) {
    errors.push('permissions must be an object');
  } else {
    for (const [key, value] of Object.entries(perms)) {
      if (!PERMISSION_KEYS.includes(key)) errors.push(`unknown permission: ${key}`);
      else if (typeof value !== 'boolean') errors.push(`${key} must be true or false`);
    }
  }

  if (!VISIBILITY_OPTIONS.includes(body?.visibility)) {
    errors.push('visibility must be "assigned" or "all"');
  }

  if (errors.length) return { errors };

  return {
    value: {
      name,
      visibility: body.visibility,
      permissions: Object.fromEntries(PERMISSION_KEYS.map((k) => [k, perms[k] === true])),
    },
  };
}
