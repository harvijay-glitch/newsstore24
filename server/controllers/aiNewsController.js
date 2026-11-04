import mongoose from "mongoose";
import { createHash } from "node:crypto";
import News from "../models/News.js";
import NewsOpportunity from "../models/NewsOpportunity.js";
import NewsAutomationConfig from "../models/NewsAutomationConfig.js";
import { recordAuditEvent } from "../services/auditService.js";
import { groupDuplicateOpportunities } from "../services/liveNewsFeeds.js";
import {
  createOpportunityArticleDraft,
  createArticleRewriteDraft,
  generateOriginalNewsDraft,
} from "../services/aiNewsService.js";
import {
  AUTOMATION_CATEGORIES,
  getNewsAutomationSettings,
  listNewsAutomationLogs,
} from "../services/newsAutomationService.js";

const publicSettings = (settings) => ({
  enabled: settings.enabled,
  mode: settings.mode,
  frequencyMinutes: settings.frequencyMinutes,
  allowedCategories: settings.allowedCategories || [],
  minimumQualityScore: settings.minimumQualityScore,
  requireSourceVerification: true,
  requireSeoMetadata: true,
  requireArticleCompleteness: true,
  nextRunAt: settings.nextRunAt || null,
  lastRunAt: settings.lastRunAt || null,
  lastRunStatus: settings.lastRunStatus || "never",
});

const statusForGenerationError = (error) => {
  if (/not found/i.test(error.message)) return 404;
  if (/only newsstore24-authored/i.test(error.message)) return 403;
  if (/openrouter_api_key is not configured/i.test(error.message)) return 503;
  if (/article id is invalid|topic, primary keyword|source note|between one and five|secondary keywords must|primary keyword must|opportunity source is not|opportunity has no matched|rewrite focus/i.test(error.message)) return 400;
  return 502;
};

export const createAiNewsDraftHandler = ({
  generateDraft,
  auditAction,
  auditDetails,
  successMessage,
  auditFailureMessage,
  failureLogMessage,
  generationFailureMessage,
  auditWriter = recordAuditEvent,
}) => async (req, res) => {
  let draft;
  try {
    const requestKey = createHash("sha256")
      .update(`${req.user._id}:${auditAction}:${JSON.stringify(req.body || {})}`)
      .digest("hex");
    draft = await generateDraft({ ...req.body, createdBy: req.user._id }, { idempotencyKey: requestKey });
  } catch (error) {
    console.error(failureLogMessage, error.name || "Error");
    const status = statusForGenerationError(error);
    return res.status(status).json({
      success: false,
      message: status === 502 ? generationFailureMessage : error.message,
    });
  }

  try {
    await auditWriter(req, auditAction, draft._id, "news", null, auditDetails(draft));
    return res.status(201).json({ success: true, auditLogged: true, message: successMessage, news: draft });
  } catch (error) {
    console.error("AI draft was saved but audit logging failed:", error.name || "Error");
    return res.status(201).json({
      success: true,
      auditLogged: false,
      message: `${auditFailureMessage} Retrying this request will reuse draft ${draft._id}.`,
      news: draft,
    });
  }
};

export const generateAiNewsDraft = createAiNewsDraftHandler({
  generateDraft: generateOriginalNewsDraft,
  auditAction: "content.ai_draft.generate",
  auditDetails: (draft) => ({
    title: draft.title,
    generationType: draft.aiGenerationType,
    publishStatus: draft.publishStatus,
  }),
  successMessage: "AI-assisted article saved as a draft for editorial verification.",
  auditFailureMessage: "The draft was saved, but its audit record could not be written.",
  failureLogMessage: "AI news draft generation failed:",
  generationFailureMessage: "The AI provider could not produce a valid draft. The article was not saved.",
});

export const rewriteAiNewsDraft = createAiNewsDraftHandler({
  generateDraft: createArticleRewriteDraft,
  auditAction: "content.ai_rewrite.create_revision",
  auditDetails: (draft) => ({
    revisionOf: draft.revisionOf,
    publishStatus: draft.publishStatus,
  }),
  successMessage: "A separate revision draft was created; the original article was not changed.",
  auditFailureMessage: "The revision draft was saved, but its audit record could not be written.",
  failureLogMessage: "AI article rewrite failed:",
  generationFailureMessage: "The AI provider could not produce a valid revision. The original article was not changed.",
});

export const generateOpportunityNewsDraft = async (req, res) => {
  const opportunityId = req.params.id;
  if (!mongoose.isValidObjectId(opportunityId)) return res.status(404).json({ success: false, message: "Opportunity not found." });
  const regenerate = req.body?.regenerate === true;
  const requestedIds = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids)] : [opportunityId];
  if (!requestedIds.length || requestedIds.length > 10 || requestedIds.some((id) => !mongoose.isValidObjectId(id))
    || !requestedIds.includes(opportunityId)) {
    return res.status(400).json({ success: false, message: "Opportunity ids are invalid." });
  }
  try {
    const opportunity = await NewsOpportunity.findById(opportunityId);
    if (!opportunity) return res.status(404).json({ success: false, message: "Opportunity not found." });
    const related = await NewsOpportunity.find({ _id: { $in: requestedIds } }).lean();
    const groups = groupDuplicateOpportunities(related);
    if (related.length !== requestedIds.length || groups.length !== 1 || groups[0].ids.length !== requestedIds.length) {
      return res.status(400).json({ success: false, message: "Opportunity ids must identify one complete duplicate-story group." });
    }
    if (related.some((item) => item.status === "dismissed"
      || item.suggestedAction === "review_existing_article"
      || item.matchingArticles?.length)) {
      return res.status(409).json({ success: false, message: "Dismissed opportunities or existing article coverage must be reviewed before generating a draft." });
    }
    let existingArticles = related.flatMap((item) => item.generatedArticleIds || []);
    if (!existingArticles.length) {
      existingArticles = (await News.find({ generatedFromOpportunity: { $in: requestedIds } }).select("_id +generatedFromOpportunity").lean())
        .map((item) => item._id);
    }
    if (!regenerate && existingArticles.length) {
      return res.status(409).json({
        success: false,
        message: "This opportunity already has a generated draft. Request a separate revision explicitly to generate another.",
        articleIds: existingArticles,
      });
    }
    if (related.some((item) => item.articleGenerationStatus === "processing")) {
      return res.status(409).json({ success: false, message: "Draft generation is already in progress for this opportunity." });
    }
    const representativeId = String(groups[0]._id);
    const filter = {
      _id: representativeId,
      articleGenerationStatus: { $ne: "processing" },
      ...(regenerate ? {} : {
        $or: [{ generatedArticleIds: { $size: 0 } }, { generatedArticleIds: { $exists: false } }],
      }),
    };
    const claimed = await NewsOpportunity.findOneAndUpdate(
      filter,
      { $set: { articleGenerationStatus: "processing" } },
      { returnDocument: "after" }
    );
    if (!claimed) return res.status(409).json({ success: false, message: "Opportunity generation state changed. Reload and try again." });

    try {
      const draft = await createOpportunityArticleDraft(claimed, { createdBy: req.user._id });
      await NewsOpportunity.updateOne(
        { _id: claimed._id, articleGenerationStatus: "processing" },
        { $set: { articleGenerationStatus: "generated" }, $addToSet: { generatedArticleIds: draft._id } }
      );
      await NewsOpportunity.updateMany(
        { _id: { $in: requestedIds, $ne: claimed._id }, articleGenerationStatus: { $ne: "processing" } },
        { $set: { articleGenerationStatus: "generated" }, $addToSet: { generatedArticleIds: draft._id } }
      );
      await recordAuditEvent(req, "content.ai_opportunity.generate_draft", draft._id, "news", null, {
        opportunityId: claimed._id,
        publishStatus: draft.publishStatus,
      });
      return res.status(201).json({
        success: true,
        message: "A separate article draft was created. It has not been published.",
        news: draft,
      });
    } catch (error) {
      await NewsOpportunity.updateOne({ _id: claimed._id, articleGenerationStatus: "processing" }, { $set: { articleGenerationStatus: "failed" } });
      throw error;
    }
  } catch (error) {
    console.error("Opportunity article generation failed:", error.name || "Error");
    const status = statusForGenerationError(error);
    res.status(status).json({
      success: false,
      message: status === 502 ? "The AI provider could not produce a valid draft. No article was published." : error.message,
    });
  }
};

export const updateArticleVerification = async (req, res) => {
  const { sourceVerificationStatus, factCheckStatus } = req.body || {};
  if (!mongoose.isValidObjectId(req.params.id)
    || !["pending", "verified", "failed"].includes(sourceVerificationStatus)
    || !["Verified", "Developing", "Rumor"].includes(factCheckStatus)
    || ((sourceVerificationStatus === "verified") !== (factCheckStatus === "Verified"))) {
    return res.status(400).json({ success: false, message: "Source and fact verification status must be valid and consistent." });
  }
  try {
    const item = await News.findById(req.params.id).select("+sourceVerificationStatus +sourceAvailability");
    if (!item) return res.status(404).json({ success: false, message: "News item not found." });
    const before = {
      sourceVerificationStatus: item.sourceVerificationStatus,
      sourceAvailability: item.sourceAvailability,
      factCheckStatus: item.factCheckStatus,
    };
    item.sourceVerificationStatus = sourceVerificationStatus;
    item.sourceAvailability = sourceVerificationStatus === "verified"
      ? "available"
      : sourceVerificationStatus === "failed" ? "unavailable" : "unknown";
    item.factCheckStatus = factCheckStatus;
    await item.save();
    await recordAuditEvent(req, "content.source_verification.update", item._id, "news", before, {
      sourceVerificationStatus,
      sourceAvailability: item.sourceAvailability,
      factCheckStatus,
    });
    res.json({ success: true, news: { _id: item._id, sourceVerificationStatus, sourceAvailability: item.sourceAvailability, factCheckStatus } });
  } catch (error) {
    console.error("Article source verification update failed:", error.name || "Error");
    res.status(500).json({ success: false, message: "Article verification status could not be updated." });
  }
};

export const getAiNewsAutomationSettings = async (req, res) => {
  try {
    res.json({ success: true, settings: publicSettings(await getNewsAutomationSettings()), categories: AUTOMATION_CATEGORIES });
  } catch (error) {
    console.error("AI news automation settings load failed:", error.name || "Error");
    res.status(500).json({ success: false, message: "Automation settings could not be loaded." });
  }
};

export const updateAiNewsAutomationSettings = async (req, res) => {
  const body = req.body || {};
  const categories = Array.isArray(body.allowedCategories) ? [...new Set(body.allowedCategories)] : null;
  const valid = typeof body.enabled === "boolean"
    && ["manual", "automatic"].includes(body.mode)
    && Number.isInteger(body.frequencyMinutes) && body.frequencyMinutes >= 15 && body.frequencyMinutes <= 10080
    && Number.isInteger(body.minimumQualityScore) && body.minimumQualityScore >= 0 && body.minimumQualityScore <= 100
    && categories !== null && categories.every((category) => AUTOMATION_CATEGORIES.includes(category))
    && body.requireSourceVerification !== false
    && body.requireSeoMetadata !== false
    && body.requireArticleCompleteness !== false;
  if (!valid || (body.enabled && !categories.length)) {
    return res.status(400).json({
      success: false,
      message: "Settings are invalid. Source verification, SEO metadata, and completeness checks cannot be disabled; enabled processing requires at least one allowed category.",
    });
  }
  try {
    const before = await getNewsAutomationSettings();
    const nextRunAt = body.enabled ? new Date() : null;
    const settings = await NewsAutomationConfig.findOneAndUpdate(
      { key: "ai-news-automation" },
      {
        $set: {
          enabled: body.enabled,
          mode: body.mode,
          frequencyMinutes: body.frequencyMinutes,
          allowedCategories: categories,
          minimumQualityScore: body.minimumQualityScore,
          requireSourceVerification: true,
          requireSeoMetadata: true,
          requireArticleCompleteness: true,
          nextRunAt,
          updatedBy: req.user._id,
        },
        $setOnInsert: { key: "ai-news-automation", lastRunStatus: "never" },
      },
      { upsert: true, returnDocument: "after", runValidators: true }
    ).lean();
    const safeSettings = publicSettings(settings);
    await recordAuditEvent(req, "settings.ai_news_automation.update", settings._id, "news_automation", publicSettings(before), safeSettings);
    res.json({ success: true, settings: safeSettings, categories: AUTOMATION_CATEGORIES });
  } catch (error) {
    console.error("AI news automation settings update failed:", error.name || "Error");
    res.status(500).json({ success: false, message: "Automation settings could not be saved." });
  }
};

export const getAiNewsAutomationLogs = async (req, res) => {
  const limit = Number(req.query.limit) || 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return res.status(400).json({ success: false, message: "Log limit must be between 1 and 100." });
  }
  try {
    res.json({ success: true, logs: await listNewsAutomationLogs(limit) });
  } catch (error) {
    console.error("AI news automation logs load failed:", error.name || "Error");
    res.status(500).json({ success: false, message: "Automation logs could not be loaded." });
  }
};
