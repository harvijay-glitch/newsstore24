import test from "node:test";
import assert from "node:assert/strict";
import {
  canAccessOwnedDraft,
  hasPermission,
  hasRole,
  isLastActiveSuperAdmin,
  normalizeRole,
} from "../auth/roles.js";
import {
  getRoleMigrationMode,
  getRoleMigrationSelector,
  getRoleMigrationUpdate,
} from "../auth/roleMigration.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import { hasRolePermission } from "../../src/services/rolePermissions.js";
import User from "../models/User.js";
import News from "../models/News.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import newsRouter from "../routes/newsRoutes.js";
import authRouter from "../routes/authRoutes.js";
import aiRouter from "../routes/aiRoutes.js";
import { login } from "../controllers/authController.js";
import { createAdminNews, getAdminNewsById, getBookmarkedNews, toggleBookmark, updateAdminNews } from "../controllers/newsController.js";

const roleMatrix = {
  super_admin: [
    "dashboard:read", "content:read", "content:manage", "content:publish", "content:delete",
    "content:feature", "analytics:read", "media:read", "media:manage", "media:delete",
    "pages:manage", "users:manage", "system:manage", "seo:read", "monetization:read",
  ],
  administrator: [
    "dashboard:read", "content:read", "content:manage", "content:publish", "content:delete",
    "content:feature", "analytics:read", "media:read", "media:manage", "media:delete",
    "pages:manage", "monetization:read",
  ],
  seo_manager: ["seo:read"],
  editor: ["content:read", "content:manage", "content:publish", "media:read", "media:manage"],
  contributor: ["content:create_draft", "content:read_own", "content:edit_own"],
};

const allPermissions = [...new Set(Object.values(roleMatrix).flat())];

test("legacy admin role resolves to Administrator permissions", () => {
  assert.equal(normalizeRole("admin"), "administrator");
  assert.equal(hasRole("admin", "administrator"), true);
  assert.equal(hasPermission("admin", "analytics:read"), true);
  assert.equal(hasPermission("admin", "users:manage"), false);
});

test("unknown roles fail closed to contributor permissions", () => {
  assert.equal(normalizeRole("unexpected-role"), "contributor");
  assert.equal(hasPermission("unexpected-role", "content:create_draft"), true);
  assert.equal(hasPermission("unexpected-role", "content:publish"), false);
  assert.equal(hasPermission("unexpected-role", "users:manage"), false);
});

test("role matrix keeps management boundaries distinct", () => {
  assert.equal(hasPermission("super_admin", "users:manage"), true);
  assert.equal(hasPermission("administrator", "users:manage"), false);
  assert.equal(hasPermission("seo_manager", "seo:read"), true);
  assert.equal(hasPermission("seo_manager", "analytics:read"), false);
  assert.equal(hasPermission("editor", "content:publish"), true);
  assert.equal(hasPermission("editor", "content:delete"), false);
  assert.equal(hasPermission("contributor", "content:edit_own"), true);
  assert.equal(hasPermission("contributor", "content:publish"), false);
});

test("full backend permission matrix matches frontend navigation matrix", () => {
  for (const [role, allowedPermissions] of Object.entries(roleMatrix)) {
    for (const permission of allPermissions) {
      const expected = allowedPermissions.includes(permission);
      assert.equal(hasPermission(role, permission), expected, `${role} backend ${permission}`);
      assert.equal(hasRolePermission(role, [permission]), expected, `${role} frontend ${permission}`);
    }
  }
});

test("contributor access is limited to the contributor's own drafts", () => {
  const ownDraft = { role: "contributor", ownerId: "owner-1", actorId: "owner-1", status: "draft" };
  assert.equal(canAccessOwnedDraft(ownDraft), true);
  assert.equal(canAccessOwnedDraft({ ...ownDraft, ownerId: "owner-2" }), false);
  assert.equal(canAccessOwnedDraft({ ...ownDraft, status: "published" }), false);
  assert.equal(canAccessOwnedDraft({ ...ownDraft, role: "editor" }), false);
});

test("last active Super Admin cannot be demoted or deactivated", () => {
  assert.equal(isLastActiveSuperAdmin({
    role: "super_admin", isActive: true, nextRole: "administrator", nextIsActive: true, activeSuperAdminCount: 1,
  }), true);
  assert.equal(isLastActiveSuperAdmin({
    role: "super_admin", isActive: true, nextRole: "super_admin", nextIsActive: false, activeSuperAdminCount: 1,
  }), true);
  assert.equal(isLastActiveSuperAdmin({
    role: "super_admin", isActive: true, nextRole: "administrator", nextIsActive: true, activeSuperAdminCount: 2,
  }), false);
  assert.equal(isLastActiveSuperAdmin({
    role: "administrator", isActive: true, nextRole: "contributor", nextIsActive: false, activeSuperAdminCount: 1,
  }), false);
});

test("permission middleware denies unauthorized roles and allows authorized roles", () => {
  const handler = requirePermission("users:manage");
  let result;
  const response = {
    status(code) {
      result = { status: code };
      return this;
    },
    json(body) {
      result.body = body;
      return this;
    },
  };
  handler({ user: { role: "administrator" } }, response, () => { result = { next: true }; });
  assert.equal(result.status, 403);
  handler({ user: { role: "super_admin" } }, response, () => { result = { next: true }; });
  assert.deepEqual(result, { next: true });
});

test("role migration defaults to dry-run and rollback is limited to marked accounts", () => {
  assert.equal(getRoleMigrationMode([]), "dry-run");
  assert.equal(getRoleMigrationMode(["--apply"]), "apply");
  assert.equal(getRoleMigrationMode(["--rollback"]), "rollback-dry-run");
  assert.equal(getRoleMigrationMode(["--rollback", "--apply"]), "rollback");
  assert.equal(getRoleMigrationMode(["--apply", "--rollback"]), "rollback");
  assert.deepEqual(getRoleMigrationSelector("dry-run"), { role: "admin" });
  assert.deepEqual(getRoleMigrationSelector("rollback"), {
    role: "administrator",
    roleMigrationFrom: "admin",
  });
  assert.deepEqual(getRoleMigrationUpdate("apply"), {
    $set: { role: "administrator", roleMigrationFrom: "admin" },
  });
  assert.deepEqual(getRoleMigrationUpdate("rollback"), {
    $set: { role: "admin" },
    $unset: { roleMigrationFrom: 1 },
  });
});

test("authentication trusts the current database role and rejects inactive users", async () => {
  const originalFindById = User.findById;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "rbac-test-secret-only";
  const token = jwt.sign({ role: "super_admin" }, process.env.JWT_SECRET, { subject: "user-1" });
  const makeResponse = () => ({
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  try {
    User.findById = () => ({
      select: async () => ({ _id: "user-1", role: "contributor", isActive: true }),
    });
    const activeResponse = makeResponse();
    const activeRequest = { headers: { authorization: `Bearer ${token}` } };
    let activeNext = false;
    await requireAuth(activeRequest, activeResponse, () => { activeNext = true; });
    assert.equal(activeNext, true);
    assert.equal(activeRequest.user.role, "contributor");
    const deniedResponse = {
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    requirePermission("users:manage")(activeRequest, deniedResponse, () => { throw new Error("Permission bypassed"); });
    assert.equal(deniedResponse.statusCode, 403);

    User.findById = () => ({
      select: async () => ({ _id: "user-1", role: "super_admin", isActive: false }),
    });
    const inactiveResponse = makeResponse();
    let inactiveNext = false;
    await requireAuth(
      { headers: { authorization: `Bearer ${token}` } },
      inactiveResponse,
      () => { inactiveNext = true; }
    );
    assert.equal(inactiveNext, false);
    assert.equal(inactiveResponse.statusCode, 401);
  } finally {
    User.findById = originalFindById;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test("legacy Administrator login returns a canonical role without exposing hashes", async () => {
  const originalFindOne = User.findOne;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "rbac-login-test-secret";
  const password = "test-password-only";
  const passwordHash = await bcrypt.hash(password, 4);
  const user = {
    _id: "legacy-user",
    name: "Legacy admin",
    email: "legacy@example.test",
    role: "admin",
    passwordHash,
    isActive: true,
  };
  User.findOne = () => ({ select: async () => user });
  const makeResponse = () => ({
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  try {
    const response = makeResponse();
    await login({ body: { email: user.email, password } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.user.role, "administrator");
    assert.equal("passwordHash" in response.body.user, false);
    assert.equal(jwt.verify(response.body.token, process.env.JWT_SECRET).sub, "legacy-user");

    user.isActive = false;
    const inactiveResponse = makeResponse();
    await login({ body: { email: user.email, password } }, inactiveResponse);
    assert.equal(inactiveResponse.statusCode, 401);
  } finally {
    User.findOne = originalFindOne;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test("contributor draft creation ignores ownership and publish fields in request bodies", async () => {
  const originalCountDocuments = News.countDocuments;
  const originalCreate = News.create;
  let created;
  News.countDocuments = async () => 0;
  News.create = async (data) => {
    created = data;
    return {
      ...data,
      _id: "created-draft",
      toObject() { return { ...this }; },
    };
  };
  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  try {
    await createAdminNews({
      user: { _id: "contributor-1", role: "contributor", name: "Contributor" },
      body: {
        title: "My draft",
        url: "https://example.test/draft",
        createdBy: "another-user",
        status: "published",
        publishStatus: "published",
        aiStatus: "completed",
        featured: true,
        aiSummary: "Injected summary",
        authorName: "Injected owner",
      },
    }, response);
    assert.equal(response.statusCode, 201);
    assert.equal(created.createdBy, "contributor-1");
    assert.equal(created.publishStatus, "draft");
    assert.equal(created.featured, false);
    assert.equal(created.aiSummary, "");
    assert.equal(created.authorName, "Contributor");
  } finally {
    News.countDocuments = originalCountDocuments;
    News.create = originalCreate;
  }
});

test("contributor item APIs scope lookup to the caller's own draft", async () => {
  const originalFindOne = News.findOne;
  let query;
  News.findOne = (filter) => {
    query = filter;
    const result = {
      lean: async () => null,
      then(resolve) { resolve(null); },
      select() { return this; },
    };
    return result;
  };
  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  try {
    const req = {
      user: { _id: "contributor-1", role: "contributor" },
      params: { id: "another-users-draft" },
    };
    await getAdminNewsById(req, response);
    assert.equal(response.statusCode, 404);
    assert.deepEqual(query, {
      _id: "another-users-draft",
      createdBy: "contributor-1",
      publishStatus: "draft",
    });

    response.statusCode = 200;
    await updateAdminNews({ ...req, body: { title: "Attempted edit" } }, response);
    assert.equal(response.statusCode, 404);
    assert.deepEqual(query, {
      _id: "another-users-draft",
      createdBy: "contributor-1",
      publishStatus: "draft",
    });
  } finally {
    News.findOne = originalFindOne;
  }
});

test("public bookmark endpoints cannot expose or alter drafts", async () => {
  const originalFindOne = News.findOne;
  const originalFind = News.find;
  let singleFilter;
  let listFilter;
  News.findOne = async (filter) => { singleFilter = filter; return null; };
  News.find = (filter) => {
    listFilter = filter;
    return { sort: async () => [] };
  };
  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  try {
    await toggleBookmark({ params: { id: "draft-id" } }, response);
    assert.equal(response.statusCode, 404);
    assert.deepEqual(singleFilter, {
      _id: "draft-id",
      publishStatus: "published",
      aiStatus: "completed",
    });
    await getBookmarkedNews({}, response);
    assert.deepEqual(listFilter, {
      bookmarked: true,
      publishStatus: "published",
      aiStatus: "completed",
    });
  } finally {
    News.findOne = originalFindOne;
    News.find = originalFind;
  }
});

test("every admin and AI API route has authentication and a permission gate", () => {
  const protectedRouters = [
    { name: "news", router: newsRouter, isProtected: (path) => path.startsWith("/admin/") || path === "/analytics" },
    { name: "auth", router: authRouter, isProtected: (path) => path.startsWith("/admin/") },
    { name: "ai", router: aiRouter, isProtected: () => true },
  ];

  for (const { name, router, isProtected } of protectedRouters) {
    const protectedRoutes = router.stack
      .filter((layer) => layer.route && isProtected(layer.route.path))
      .map((layer) => ({ path: layer.route.path, handlers: layer.route.stack.map((item) => item.handle) }));
    assert.ok(protectedRoutes.length > 0, `${name} routes were discovered`);
    for (const route of protectedRoutes) {
      assert.ok(route.handlers.some((handler) => handler.name === "requireAuth"), `${name} ${route.path} requires auth`);
      const permissionGate = route.handlers.find((handler) => Array.isArray(handler.requiredPermissions));
      assert.ok(permissionGate, `${name} ${route.path} requires explicit permission`);

      for (const [role, allowedPermissions] of Object.entries(roleMatrix)) {
        const expected = permissionGate.requiredPermissions.some((permission) => allowedPermissions.includes(permission));
        let statusCode = 200;
        permissionGate(
          { user: { role } },
          {
            status(code) { statusCode = code; return this; },
            json() { return this; },
          },
          () => {},
        );
        assert.equal(statusCode, expected ? 200 : 403, `${name} ${route.path} for ${role}`);
      }
    }
  }
});
