import express from "express";
import { getCurrentUser, login } from "../controllers/authController.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import {
  createUser,
  getUser,
  getUserAudit,
  listAuditEvents,
  listUsers,
  updateUserActive,
  updateUserRole,
} from "../controllers/userManagementController.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";

const router = express.Router();

router.post("/login", login);
router.get("/me", requireAuth, getCurrentUser);
router.get("/admin/users", requireAuth, requirePermission("users:manage"), listUsers);
router.post("/admin/users", requireAuth, requirePermission("users:manage"), createUser);
router.get("/admin/audit", requireAuth, requirePermission("users:manage"), listAuditEvents);
router.get("/admin/users/:id/audit", requireAuth, requirePermission("users:manage"), getUserAudit);
router.get("/admin/users/:id", requireAuth, requirePermission("users:manage"), getUser);
router.patch("/admin/users/:id/role", requireAuth, requirePermission("users:manage"), updateUserRole);
router.patch("/admin/users/:id/active", requireAuth, requirePermission("users:manage"), updateUserActive);

export default router;
