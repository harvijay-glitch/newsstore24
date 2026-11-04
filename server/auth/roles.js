export const ROLES = Object.freeze([
  "super_admin",
  "administrator",
  "seo_manager",
  "editor",
  "contributor",
]);

export const ROLE_LABELS = Object.freeze({
  super_admin: "Super Admin",
  administrator: "Administrator",
  seo_manager: "SEO Manager",
  editor: "Editor",
  contributor: "Contributor",
});

const ROLE_PERMISSIONS = Object.freeze({
  super_admin: new Set([
    "dashboard:read",
    "content:read",
    "content:manage",
    "content:publish",
    "content:delete",
    "content:feature",
    "analytics:read",
    "media:read",
    "media:manage",
    "media:delete",
    "pages:manage",
    "users:manage",
    "system:manage",
    "seo:read",
    "monetization:read",
  ]),
  administrator: new Set([
    "dashboard:read",
    "content:read",
    "content:manage",
    "content:publish",
    "content:delete",
    "content:feature",
    "analytics:read",
    "media:read",
    "media:manage",
    "media:delete",
    "pages:manage",
    "monetization:read",
  ]),
  seo_manager: new Set(["seo:read"]),
  editor: new Set([
    "content:read",
    "content:manage",
    "content:publish",
    "media:read",
    "media:manage",
  ]),
  contributor: new Set([
    "content:create_draft",
    "content:read_own",
    "content:edit_own",
  ]),
});

export const normalizeRole = (role) => {
  if (role === "admin") return "administrator";
  return ROLES.includes(role) ? role : "contributor";
};

export const hasRole = (role, ...allowedRoles) =>
  allowedRoles.includes(normalizeRole(role));

export const hasPermission = (role, permission) =>
  ROLE_PERMISSIONS[normalizeRole(role)].has(permission);

export const canAccessOwnedDraft = ({ role, ownerId, actorId, status }) =>
  hasRole(role, "contributor")
  && String(ownerId || "") === String(actorId || "")
  && status === "draft";

export const isLastActiveSuperAdmin = ({ role, isActive, nextRole, nextIsActive, activeSuperAdminCount }) =>
  hasRole(role, "super_admin")
  && isActive !== false
  && (nextRole !== "super_admin" || nextIsActive === false)
  && activeSuperAdminCount <= 1;
