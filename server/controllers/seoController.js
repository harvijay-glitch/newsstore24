import mongoose from "mongoose";
import EditorialPlan from "../models/EditorialPlan.js";
import News from "../models/News.js";
import SeoKeyword from "../models/SeoKeyword.js";
import { initialSeoKeywords, normalizeKeyword } from "../data/seoKeywords.js";
import { buildSeoOverview } from "../services/seoAnalysis.js";
import { recordAuditEvent } from "../services/auditService.js";

const priorities = new Set(["Test first", "Build authority", "Long-term"]);
const planStatuses = new Set(["planned", "researching", "drafted", "published", "updated"]);

const normalizeKeywordInput = (body = {}) => {
  const keyword = typeof body.keyword === "string" ? body.keyword.trim().replace(/\s+/g, " ") : "";
  const key = normalizeKeyword(body.key || keyword);
  const volumeInput = body.volume;
  const difficultyInput = body.difficulty;
  const volume = Number(body.volume);
  const difficulty = Number(body.difficulty);
  const cpc = body.cpc === "" || body.cpc === null || body.cpc === undefined ? null : Number(body.cpc);
  if (!keyword || keyword.length > 120 || !key || key.length > 120
    || (typeof volumeInput !== "number" && (typeof volumeInput !== "string" || !volumeInput.trim()))
    || (typeof difficultyInput !== "number" && (typeof difficultyInput !== "string" || !difficultyInput.trim()))
    || !Number.isInteger(volume) || volume < 0
    || !Number.isInteger(difficulty) || difficulty < 0 || difficulty > 100
    || (cpc !== null && (!Number.isFinite(cpc) || cpc < 0))
    || !priorities.has(body.priority)
    || typeof body.category !== "string" || !body.category.trim()
    || typeof (body.angle || "") !== "string") {
    return null;
  }
  return {
    key: normalizeKeyword(body.key || keyword),
    keyword,
    volume,
    difficulty,
    cpc,
    priority: body.priority,
    category: body.category.trim(),
    angle: String(body.angle || "").trim(),
    deleted: false,
  };
};

const getMergedKeywords = async () => {
  const overrides = await SeoKeyword.find().lean();
  const byKey = new Map(overrides.map((item) => [item.key, item]));
  const baseKeys = new Set(initialSeoKeywords.map((item) => normalizeKeyword(item.keyword)));
  const merged = initialSeoKeywords.flatMap((item) => {
    const key = normalizeKeyword(item.keyword);
    const override = byKey.get(key);
    if (override?.deleted) return [];
    return [{ ...item, ...(override || {}), key }];
  });
  for (const item of overrides) {
    if (!baseKeys.has(item.key) && !item.deleted) merged.push(item);
  }
  return merged;
};

export const getSeoOverview = async (req, res) => {
  try {
    const [keywords, articles] = await Promise.all([
      getMergedKeywords(),
      News.find({ publishStatus: "published" })
        .select("title url slug category seoTitle metaDescription keywords primaryKeyword secondaryKeywords publishedAt updatedAt content image +keywordTargetReason")
        .sort({ publishedAt: -1 })
        .limit(5000)
        .lean(),
    ]);
    res.json({ success: true, ...buildSeoOverview({ keywords, articles }) });
  } catch (error) {
    console.error("SEO overview failed:", error.message);
    res.status(500).json({ success: false, message: "SEO opportunity data could not be loaded." });
  }
};

export const saveSeoKeyword = async (req, res) => {
  const keyword = normalizeKeywordInput(req.body);
  if (!keyword) return res.status(400).json({ success: false, message: "Keyword fields are invalid." });
  try {
    const usesExistingKey = initialSeoKeywords.some((item) => normalizeKeyword(item.keyword) === keyword.key)
      || await SeoKeyword.exists({ key: keyword.key });
    if (req.body?.key && !usesExistingKey) {
      return res.status(400).json({ success: false, message: "Keyword record key is invalid." });
    }
    const duplicateBase = initialSeoKeywords.find(
      (item) => normalizeKeyword(item.keyword) === normalizeKeyword(keyword.keyword)
        && normalizeKeyword(item.keyword) !== keyword.key
    );
    const duplicateOverride = await SeoKeyword.findOne({
      key: { $ne: keyword.key },
      keyword: new RegExp(`^${keyword.keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
      deleted: false,
    }).lean();
    if (duplicateBase || duplicateOverride) {
      return res.status(409).json({ success: false, message: "This keyword already exists in the research database." });
    }
    const existing = await SeoKeyword.findOne({ key: keyword.key }).lean();
    const saved = await SeoKeyword.findOneAndUpdate(
      { key: keyword.key },
      { $set: keyword },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
    res.status(existing ? 200 : 201).json({ success: true, keyword: saved });
  } catch (error) {
    console.error("SEO keyword save failed:", error.message);
    res.status(500).json({ success: false, message: "Keyword could not be saved." });
  }
};

export const deleteSeoKeyword = async (req, res) => {
  const key = normalizeKeyword(req.params.key);
  if (!key) return res.status(400).json({ success: false, message: "Keyword is invalid." });
  try {
    const exists = initialSeoKeywords.some((item) => normalizeKeyword(item.keyword) === key)
      || await SeoKeyword.exists({ key });
    if (!exists) return res.status(404).json({ success: false, message: "Keyword not found." });
    await SeoKeyword.findOneAndUpdate(
      { key },
      { $set: { key, keyword: key, volume: 0, difficulty: 0, cpc: null, priority: "Long-term", category: "General", deleted: true } },
      { upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true });
  } catch (error) {
    console.error("SEO keyword delete failed:", error.message);
    res.status(500).json({ success: false, message: "Keyword could not be deleted." });
  }
};

export const listEditorialPlans = async (req, res) => {
  try {
    const plans = await EditorialPlan.find().sort({ plannedFor: 1 }).limit(500).lean();
    res.json({ success: true, plans });
  } catch (error) {
    console.error("Editorial plans load failed:", error.message);
    res.status(500).json({ success: false, message: "Editorial calendar could not be loaded." });
  }
};

export const saveEditorialPlan = async (req, res) => {
  if (req.params.id && !mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ success: false, message: "Editorial plan not found." });
  }
  const body = req.body || {};
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const primaryKeyword = typeof body.primaryKeyword === "string" ? body.primaryKeyword.trim() : "";
  const plannedFor = new Date(body.plannedFor);
  const status = body.status || "planned";
  const secondaryKeywords = Array.isArray(body.secondaryKeywords)
    ? [...new Set(body.secondaryKeywords.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))]
    : [];
  if (!title || title.length > 200 || Number.isNaN(plannedFor.getTime())
    || !planStatuses.has(status) || typeof (body.category || "General") !== "string"
    || typeof (body.assignedTo || "") !== "string"
    || (primaryKeyword && secondaryKeywords.includes(primaryKeyword))) {
    return res.status(400).json({ success: false, message: "Editorial plan fields are invalid." });
  }

  try {
    if (primaryKeyword) {
      const duplicateFilter = {
        _id: { $ne: mongoose.isValidObjectId(req.params.id) ? req.params.id : null },
        primaryKeyword: new RegExp(`^${primaryKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        status: { $ne: "published" },
      };
      const duplicate = await EditorialPlan.findOne(duplicateFilter).lean();
      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: `This keyword is already planned for “${duplicate.title}”. Reuse it only if the editorial purpose is distinct.`,
        });
      }
    }
    const fields = {
      title,
      primaryKeyword,
      secondaryKeywords,
      category: String(body.category || "General").trim(),
      plannedFor,
      assignedTo: String(body.assignedTo || "").trim(),
      status,
    };
    const plan = req.params.id
      ? await EditorialPlan.findByIdAndUpdate(req.params.id, fields, { new: true, runValidators: true })
      : await EditorialPlan.create(fields);
    if (!plan) return res.status(404).json({ success: false, message: "Editorial plan not found." });
    res.status(req.params.id ? 200 : 201).json({ success: true, plan });
  } catch (error) {
    console.error("Editorial plan save failed:", error.message);
    res.status(500).json({ success: false, message: "Editorial plan could not be saved." });
  }
};

export const deleteEditorialPlan = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: "Editorial plan not found." });
  try {
    const plan = await EditorialPlan.findByIdAndDelete(req.params.id);
    if (!plan) return res.status(404).json({ success: false, message: "Editorial plan not found." });
    res.json({ success: true });
  } catch (error) {
    console.error("Editorial plan delete failed:", error.message);
    res.status(500).json({ success: false, message: "Editorial plan could not be deleted." });
  }
};

export const updateArticleKeywords = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: "Article not found." });
  const primaryKeyword = typeof req.body?.primaryKeyword === "string" ? req.body.primaryKeyword.trim() : "";
  const secondaryKeywords = Array.isArray(req.body?.secondaryKeywords)
    ? [...new Set(req.body.secondaryKeywords.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))]
    : [];
  const editorialReason = typeof req.body?.editorialReason === "string" ? req.body.editorialReason.trim() : "";
  if (primaryKeyword.length > 120 || secondaryKeywords.some((item) => item.length > 120)
    || editorialReason.length > 500
    || (primaryKeyword && secondaryKeywords.some((item) => normalizeKeyword(item) === normalizeKeyword(primaryKeyword)))) {
    return res.status(400).json({ success: false, message: "Article keyword assignment is invalid." });
  }
  try {
    const article = await News.findOne({ _id: req.params.id, publishStatus: "published" }).select("+keywordTargetReason");
    if (!article) return res.status(404).json({ success: false, message: "Published article not found." });
    const duplicateTarget = primaryKeyword
      ? await News.exists({
        _id: { $ne: article._id },
        publishStatus: "published",
        primaryKeyword: new RegExp(`^${primaryKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
      })
      : false;
    if (duplicateTarget && editorialReason.length < 20) {
      return res.status(409).json({
        success: false,
        message: "Another published article already targets this primary keyword. Add a clear editorial reason (at least 20 characters) before reusing it.",
      });
    }
    const before = {
      primaryKeyword: article.primaryKeyword || "",
      secondaryKeywords: article.secondaryKeywords || [],
      keywordTargetReason: article.keywordTargetReason || "",
    };
    article.primaryKeyword = primaryKeyword;
    article.secondaryKeywords = secondaryKeywords;
    article.keywordTargetReason = duplicateTarget ? editorialReason : "";
    await article.save();
    await recordAuditEvent(req, "content.seo_keywords.update", article._id, "news", before, {
      primaryKeyword,
      secondaryKeywords,
      keywordTargetReason: article.keywordTargetReason,
    });
    res.json({ success: true, article: { id: article._id, primaryKeyword, secondaryKeywords } });
  } catch (error) {
    console.error("Article keyword update failed:", error.message);
    res.status(500).json({ success: false, message: "Article keywords could not be updated." });
  }
};
