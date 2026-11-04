const rolePermissions = {
  super_admin: ["dashboard:read", "users:manage", "system:manage", "seo:read", "analytics:read", "content:read", "content:manage", "content:publish", "content:delete", "content:feature", "media:read", "media:manage", "media:delete", "pages:manage", "monetization:read"],
  administrator: ["dashboard:read", "analytics:read", "content:read", "content:manage", "content:publish", "content:delete", "content:feature", "media:read", "media:manage", "media:delete", "pages:manage", "monetization:read"],
  seo_manager: ["seo:read"],
  editor: ["content:read", "content:manage", "content:publish", "media:read", "media:manage"],
  contributor: ["content:create_draft", "content:read_own", "content:edit_own"],
};

export const normalizeRole = (role) => {
  if (role === "admin") return "administrator";
  return Object.prototype.hasOwnProperty.call(rolePermissions, role) ? role : "contributor";
};

export const hasRolePermission = (role, permissions) =>
  permissions.some((permission) => (rolePermissions[normalizeRole(role)] || []).includes(permission));

export const getRoleLabel = (role) => ({
  super_admin: "Super Admin",
  administrator: "Administrator",
  seo_manager: "SEO Manager",
  editor: "Editor",
  contributor: "Contributor",
})[normalizeRole(role)];

export const getAdminHomePath = (role) =>
  ["super_admin", "administrator", "seo_manager"].includes(normalizeRole(role))
    ? "/admin"
    : "/admin/news";
