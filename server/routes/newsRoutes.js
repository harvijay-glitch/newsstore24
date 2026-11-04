import express from "express";
import {
  fetchNews,
  getNewsSitemap,
  searchNews,
  toggleBookmark,
  getBookmarkedNews,
  getRelatedNews,
  getNewsArticle,
  getGeneratedNewsImage,
  getAuthorArticles,
  getDailyBrief,
  getRecommendations,
  getAnalytics,
  getAdminPosts,
  getAdminPostById,
  createAdminPost,
  updateAdminPost,
  deleteAdminPost,
  getAdminNews,
  createAdminNews,
  getAdminNewsById,
  updateAdminNews,
  deleteAdminNews,
  toggleFeaturedAdminNews,
  uploadMedia,
  getMedia,
  deleteMedia,
  getCmsPage,
  getAdminPages,
  upsertAdminPage,
} from "../controllers/newsController.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import { requireOwnedDraft } from "../middleware/ownedDraftMiddleware.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";
import {
  deleteEditorialPlan,
  deleteSeoKeyword,
  getSeoOverview,
  listEditorialPlans,
  saveEditorialPlan,
  saveSeoKeyword,
  updateArticleKeywords,
} from "../controllers/seoController.js";
import {
  addLiveOpportunityToCalendar,
  listLiveNewsOpportunities,
  refreshLiveNews,
  updateLiveNewsStatus,
} from "../controllers/liveNewsController.js";
import { generateOpportunityNewsDraft } from "../controllers/aiNewsController.js";

const router = express.Router();

// =========================
// Admin Posts CMS
// =========================
router.get("/admin/posts", requireAuth, requirePermission("content:read"), getAdminPosts);
router.get("/admin/posts/:id", requireAuth, requirePermission("content:read"), getAdminPostById);
router.post("/admin/posts", requireAuth, requirePermission("content:manage"), createAdminPost);
router.put("/admin/posts/:id", requireAuth, requirePermission("content:manage"), updateAdminPost);
router.delete("/admin/posts/:id", requireAuth, requirePermission("content:delete"), deleteAdminPost);

// =========================
// Admin News CMS
// =========================
router.get("/admin/news", requireAuth, requirePermission("content:read", "content:read_own"), getAdminNews);
router.post("/admin/news", requireAuth, requirePermission("content:manage", "content:create_draft"), createAdminNews);
router.get("/admin/news/:id", requireAuth, requirePermission("content:read", "content:read_own"), requireOwnedDraft, getAdminNewsById);
router.put("/admin/news/:id", requireAuth, requirePermission("content:manage", "content:edit_own"), requireOwnedDraft, updateAdminNews);
router.delete("/admin/news/:id", requireAuth, requirePermission("content:delete"), deleteAdminNews);
router.patch("/admin/news/:id/featured", requireAuth, requirePermission("content:feature"), toggleFeaturedAdminNews);
router.get("/admin/media", requireAuth, requirePermission("media:read"), getMedia);
router.post("/admin/media", requireAuth, requirePermission("media:manage"), uploadMedia);
router.delete("/admin/media/:id", requireAuth, requirePermission("media:delete"), deleteMedia);
router.get("/admin/pages", requireAuth, requirePermission("pages:manage"), getAdminPages);
router.put("/admin/pages", requireAuth, requirePermission("pages:manage"), upsertAdminPage);
router.get("/admin/seo", requireAuth, requirePermission("seo:read", "content:read"), getSeoOverview);
router.post("/admin/seo/keywords", requireAuth, requirePermission("content:manage"), saveSeoKeyword);
router.put("/admin/seo/keywords", requireAuth, requirePermission("content:manage"), saveSeoKeyword);
router.delete("/admin/seo/keywords/:key", requireAuth, requirePermission("content:manage"), deleteSeoKeyword);
router.get("/admin/seo/plans", requireAuth, requirePermission("seo:read", "content:read"), listEditorialPlans);
router.post("/admin/seo/plans", requireAuth, requirePermission("content:manage"), saveEditorialPlan);
router.put("/admin/seo/plans/:id", requireAuth, requirePermission("content:manage"), saveEditorialPlan);
router.delete("/admin/seo/plans/:id", requireAuth, requirePermission("content:manage"), deleteEditorialPlan);
router.patch("/admin/seo/articles/:id/keywords", requireAuth, requirePermission("content:manage"), updateArticleKeywords);
router.get("/admin/seo/live", requireAuth, requirePermission("seo:read", "content:read"), listLiveNewsOpportunities);
router.post("/admin/seo/live/refresh", requireAuth, requirePermission("content:manage"), refreshLiveNews);
router.patch("/admin/seo/live/:id/status", requireAuth, requirePermission("content:manage"), updateLiveNewsStatus);
router.post("/admin/seo/live/:id/plan", requireAuth, requirePermission("content:manage"), addLiveOpportunityToCalendar);
router.post("/admin/seo/live/:id/article", requireAuth, requirePermission("content:manage"), generateOpportunityNewsDraft);

// =========================
// Latest News
// =========================
router.get("/", fetchNews);
router.get("/sitemap.xml", getNewsSitemap);

// =========================
// Search News
// Example:
// /api/news/search?q=india
// =========================
router.get("/search", searchNews);

// =========================
// Saved News
// =========================
router.get("/saved", getBookmarkedNews);
router.get("/daily-brief", getDailyBrief);
router.get("/recommendations", getRecommendations);
router.get("/analytics", requireAuth, requirePermission("analytics:read"), getAnalytics);
router.get("/pages/:slug", getCmsPage);
router.get("/image/:fileId", getGeneratedNewsImage);
router.get("/sitemap.xml", getNewsSitemap);
router.get("/:id/related", getRelatedNews);
router.get("/author/:name", getAuthorArticles);
router.get("/:id", getNewsArticle);

// =========================
// Toggle Bookmark
// =========================
router.patch("/bookmark/:id", toggleBookmark);

export default router;
