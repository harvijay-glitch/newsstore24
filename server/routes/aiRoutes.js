import express from "express";
import { askAboutNews, getNewsSummary, getSummary } from "../controllers/aiController.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import { requirePermission, requireRole } from "../middleware/permissionMiddleware.js";
import {
  generateAiNewsDraft,
  getAiNewsAutomationLogs,
  getAiNewsAutomationSettings,
  rewriteAiNewsDraft,
  updateAiNewsAutomationSettings,
  updateArticleVerification,
} from "../controllers/aiNewsController.js";

const router = express.Router();

router.post("/summary", requireAuth, requirePermission("content:manage"), getSummary);
router.get("/summary/:id", requireAuth, requirePermission("content:publish"), getNewsSummary);
router.post("/chat", requireAuth, requirePermission("content:manage"), askAboutNews);
router.post("/drafts", requireAuth, requirePermission("content:manage"), generateAiNewsDraft);
router.post("/rewrite", requireAuth, requirePermission("content:manage"), rewriteAiNewsDraft);
router.patch("/news/:id/verification", requireAuth, requirePermission("content:publish"), updateArticleVerification);
router.get("/automation", requireAuth, requirePermission("content:manage"), requireRole("administrator", "super_admin"), getAiNewsAutomationSettings);
router.put("/automation", requireAuth, requirePermission("content:manage"), requireRole("administrator", "super_admin"), updateAiNewsAutomationSettings);
router.get("/automation/logs", requireAuth, requirePermission("content:manage"), requireRole("administrator", "super_admin"), getAiNewsAutomationLogs);

export default router;
