import { randomUUID } from "crypto";
import News from "../models/News.js";
import NewsOpportunity from "../models/NewsOpportunity.js";
import NewsTrend from "../models/NewsTrend.js";
import NewsAutomationConfig from "../models/NewsAutomationConfig.js";
import NewsAutomationLog from "../models/NewsAutomationLog.js";
import { groupDuplicateOpportunities, isAllowedOpportunitySource, refreshLiveNewsOpportunities } from "./liveNewsFeeds.js";
import { createOpportunityArticleDraft, publishAutomationDraft } from "./aiNewsService.js";
import { generateAndStoreArticleImage } from "./aiImageService.js";
import { getTrendPublisherKey, refreshTrendingTopics } from "./trendingTopicsService.js";
import { claimVerificationRetry, verifyArticleClaims } from "./claimVerificationService.js";
import { retrieveFullSourceArticle } from "./fullSourceRetrievalService.js";

export const AUTOMATION_CATEGORIES = Object.freeze(["World", "Business", "Crypto", "Technology", "Entertainment", "Sports", "General", "Finance"]);
export const AUTOMATION_DEFAULTS = Object.freeze({
  enabled: false,
  mode: "manual",
  frequencyMinutes: 60,
  allowedCategories: [],
  minimumQualityScore: 85,
  requireSourceVerification: true,
  requireSeoMetadata: true,
  requireArticleCompleteness: true,
  lastRunAt: null,
  lastRunStatus: "never",
});

export const sourceRetrievalRetry = ({ status, attempts, now, retryAt = null }) => {
  if (!status || ["blocked", "stale", "insufficient"].includes(status) || attempts >= 3 || attempts < 1) return null;
  if (retryAt) return retryAt;
  return new Date(now.getTime() + 5 * (2 ** (attempts - 1)) * 60 * 1000);
};

export const getNewsAutomationSettings = async () => {
  const settings = await NewsAutomationConfig.findOne({ key: "ai-news-automation" }).lean();
  return settings ? { ...AUTOMATION_DEFAULTS, ...settings } : { ...AUTOMATION_DEFAULTS };
};

const writeLog = (entry) => NewsAutomationLog.create(entry);

const retryFailedArticleImages = async (runId, imageGenerator, now) => {
  const drafts = await News.find({
    publishStatus: "draft",
    generatedImageStatus: "failed",
    generatedImageAttempts: { $lt: 5 },
    generatedImageNextRetryAt: { $lte: now },
  }).select("+aiGenerationType").limit(10);
  for (const article of drafts) {
    if (article.aiGenerationType !== "rss") continue;
    const result = await imageGenerator(article);
    await writeLog({
      runId,
      event: "article_image_retry",
      status: result?.status === "completed" ? "completed" : result?.status === "failed" ? "failed" : "skipped",
      articleId: article._id,
      message: result?.status === "completed"
        ? "A failed cover-image operation was retried successfully."
        : "A failed cover-image operation remains unpublished and will be retried if eligible.",
    });
  }
};

const retryClaimVerification = async (runId, claimVerifier, sourceRetriever, now) => {
  const drafts = await News.find({
    publishStatus: "draft",
    "claimVerification.status": "error",
    "claimVerification.attempts": { $lt: 3 },
    "claimVerification.nextRetryAt": { $lte: now },
  }).select("+aiGenerationType +sourceEvidence +sourceAvailability +sourceVerificationStatus +claimVerification").limit(10);
  for (const article of drafts) {
    if (article.aiGenerationType !== "rss") continue;
    try {
      const sources = [];
      for (const source of article.sourceEvidence || []) {
        const retrieved = await sourceRetriever(source.url, {
          publisher: source.publisher,
          publishedAt: source.publishedAt,
          now,
        });
        if (retrieved.status !== "available") throw new Error(retrieved.reason || "Full source article is unavailable.");
        sources.push({ ...(source.toObject ? source.toObject() : source), ...retrieved, fullText: retrieved.text });
      }
      await verifyDraftClaims({ runId, article, claimVerifier, sources, now: new Date() });
    } catch (error) {
      await verifyDraftClaims({
        runId,
        article,
        claimVerifier: async () => { throw error; },
        sources: [],
        now,
      });
    }
  }
};

const runOpportunityProcessing = async (runId, feedStatuses, settings, provider, trendRecords, imageGenerator, claimVerifier, sourceRetriever, now) => {
  const availableFeedIds = new Set(feedStatuses.filter((feed) => feed.state === "available").map((feed) => feed.id));
  const eligibleTrends = trendRecords.filter((trend) =>
    trend.generationStatus !== "drafted" && trend.topicScore >= 65 && trend.coverageScore >= 100
  );
  const eligibleIds = [...new Set(eligibleTrends.flatMap((trend) => trend.supportingOpportunityIds.map(String)))];
  if (!eligibleIds.length) return;
  const rawCandidates = await NewsOpportunity.find({ _id: { $in: eligibleIds } }).sort({ opportunityScore: -1, publishedAt: -1 });
  const trendsByOpportunityId = new Map();
  for (const trend of eligibleTrends) {
    for (const id of trend.supportingOpportunityIds.map(String)) {
      if (!trendsByOpportunityId.has(id)) trendsByOpportunityId.set(id, trend);
    }
  }
  const candidates = groupDuplicateOpportunities(rawCandidates)
    .map((item) => ({ ...item, trend: item.ids.map((id) => trendsByOpportunityId.get(id)).find(Boolean) }))
    .filter((item) => item.trend && item.status !== "dismissed" && item.suggestedAction === "consider_new_coverage")
    .filter((item) => settings.allowedCategories.includes(item.category))
    .slice(0, 10);

  for (const candidate of candidates) {
    const currentSettings = await NewsAutomationConfig.findOne({ key: "ai-news-automation", enabled: true }).lean();
    if (!currentSettings) break;
    const opportunityIds = candidate.ids || [String(candidate._id)];
    const related = await NewsOpportunity.find({ _id: { $in: opportunityIds } })
      .select("articleGenerationStatus generatedArticleIds feedId sourceSummary sourceUrl publishedAt title publisher matchedKeywords primaryKeyword secondaryKeywords category editorialReason matchingArticles suggestedAction status sourceRetryAt sourceRetrievalStatus sourceRetrievalAttempts")
      .lean();
    if (related.some((item) => item.sourceRetryAt && new Date(item.sourceRetryAt) > now)) continue;
    if (related.some((item) => Number(item.sourceRetrievalAttempts || 0) >= 3)) continue;
    if (related.some((item) => item.articleGenerationStatus === "processing"
      || item.articleGenerationStatus === "generated"
      || item.generatedArticleIds?.length)) {
      await writeLog({ runId, event: "rss_opportunity", status: "skipped", opportunityId: candidate._id, message: "A duplicate story group already has a generated draft or an active generation." });
      continue;
    }
    if (related.some((item) => item.suggestedAction === "review_existing_article" || item.matchingArticles?.length)) {
      await writeLog({ runId, event: "rss_opportunity", status: "skipped", opportunityId: candidate._id, message: "Existing article coverage was found in this duplicate-story group." });
      continue;
    }
    const sourceCandidate = related.find((item) =>
      item.status !== "dismissed"
      && availableFeedIds.has(item.feedId)
      && item.sourceSummary?.length >= 80
      && isAllowedOpportunitySource(item.sourceUrl)
    );
    const corroboratingSources = related.filter((item) =>
      availableFeedIds.has(item.feedId)
      && item.sourceSummary?.length >= 80
      && isAllowedOpportunitySource(item.sourceUrl)
    );
    if (!sourceCandidate || new Set(corroboratingSources.map((item) => getTrendPublisherKey(item.sourceUrl)).filter(Boolean)).size < 2) {
      await writeLog({ runId, event: "rss_opportunity", status: "skipped", opportunityId: candidate._id, message: "Trend coverage needs two available, independent approved RSS publishers with sufficient summaries." });
      continue;
    }
    const claimed = await NewsOpportunity.findOneAndUpdate(
      {
        _id: candidate._id,
        articleGenerationStatus: { $in: ["not_started", "failed"] },
        $or: [{ generatedArticleIds: { $size: 0 } }, { generatedArticleIds: { $exists: false } }],
      },
      { $set: { articleGenerationStatus: "processing" } },
      { returnDocument: "after" }
    );
    if (!claimed) continue;

    try {
      const retrievedSources = [];
      for (const item of corroboratingSources) {
        const retrieval = await sourceRetriever(item.sourceUrl, {
          publisher: item.publisher,
          publishedAt: item.publishedAt,
          now,
        });
        await writeLog({
          runId,
          event: "source_retrieval",
          status: retrieval.status === "available" ? "completed" : "skipped",
          opportunityId: item._id,
          message: retrieval.status === "available"
            ? "Full publisher article text was retrieved under the publisher's robots policy."
            : retrieval.reason || "Full source article was unavailable; generation was stopped.",
          details: { retrievalStatus: retrieval.status, sourceUrl: item.sourceUrl, retryAt: retrieval.retryAt || null },
        });
        if (retrieval.status !== "available") {
          const error = new Error(retrieval.reason || "Full source article is unavailable.");
          error.name = "SourceRetrievalError";
          error.retryAt = retrieval.retryAt || null;
          error.retrievalStatus = retrieval.status;
          throw error;
        }
        retrievedSources.push({
          ...item,
          fullText: retrieval.text,
          publishedAt: retrieval.publishedAt,
          retrievedAt: retrieval.retrievedAt,
          retrievalStatus: "available",
        });
      }
      if (new Set(retrievedSources.map((item) => getTrendPublisherKey(item.sourceUrl)).filter(Boolean)).size < 2) {
        throw new Error("Full source articles do not come from two independent publishers.");
      }
      await NewsOpportunity.updateMany(
        { _id: { $in: opportunityIds } },
        { $set: { sourceRetryAt: null, sourceRetrievalStatus: "available", sourceRetrievalAttempts: 0 } }
      );
      const retrievedSourceCandidate = retrievedSources.find((item) => String(item._id) === String(sourceCandidate._id));
      const articleOpportunity = { ...retrievedSourceCandidate, _id: claimed._id };
      const article = await createOpportunityArticleDraft(articleOpportunity, {
        generationType: "rss",
        sourceAvailable: true,
        supportingOpportunities: retrievedSources.filter((item) => String(item._id) !== String(sourceCandidate._id)),
        provider,
      });
      let imageResult;
      let imageErrorType = "";
      try {
        imageResult = await imageGenerator(article);
      } catch (error) {
        imageResult = { status: "failed" };
        imageErrorType = String(error.name || "Error").slice(0, 80);
      }
      await writeLog({
        runId,
        event: "article_image",
        status: imageResult?.status === "completed" ? "completed" : imageResult?.status === "failed" ? "failed" : "skipped",
        articleId: article._id,
        opportunityId: claimed._id,
        message: imageResult?.status === "completed"
          ? "An original cover image was generated and stored."
          : "No cover image was stored; the article remains an unpublished draft.",
        ...(imageErrorType ? { details: { errorType: imageErrorType } } : {}),
      });
      await verifyDraftClaims({
        runId,
        article,
        claimVerifier,
        sources: retrievedSources.map((item) => ({
          url: item.sourceUrl,
          publisher: item.publisher,
          title: item.title,
          publishedAt: item.publishedAt,
          retrievedAt: item.retrievedAt,
          retrievalStatus: item.retrievalStatus,
          text: item.fullText,
        })),
        now: new Date(),
      });
      await NewsOpportunity.updateOne(
        { _id: claimed._id, articleGenerationStatus: "processing" },
        { $set: { articleGenerationStatus: "generated" }, $addToSet: { generatedArticleIds: article._id } }
      );
      await NewsOpportunity.updateMany(
        { _id: { $in: opportunityIds, $ne: claimed._id }, articleGenerationStatus: { $ne: "processing" } },
        { $set: { articleGenerationStatus: "generated" }, $addToSet: { generatedArticleIds: article._id } }
      );
      await writeLog({
        runId,
        event: "rss_opportunity",
        status: "drafted",
        articleId: article._id,
        opportunityId: claimed._id,
        message: article.claimVerification?.status === "passed"
          ? "An attributed draft passed strict claim evidence checks; it remains unpublished pending the remaining publication gates."
          : "An attributed draft was created but failed or could not complete claim verification; it remains unpublished.",
      });
      await NewsTrend.updateOne(
        { _id: candidate.trend._id },
        { $set: { generationStatus: "drafted", generatedArticleId: article._id } }
      );
    } catch (error) {
      const opportunityStatus = error.name === "SourceRetrievalError"
        ? error.retrievalStatus || "unavailable"
        : null;
      const previousAttempts = Math.max(0, ...related.map((item) => Number(item.sourceRetrievalAttempts || 0)));
      const permanentSourceFailure = ["blocked", "stale", "insufficient"].includes(opportunityStatus);
      const sourceAttempts = opportunityStatus
        ? permanentSourceFailure ? 3 : Math.min(3, previousAttempts + 1)
        : previousAttempts;
      const retryAt = sourceRetrievalRetry({
        status: opportunityStatus,
        attempts: sourceAttempts,
        now,
        retryAt: error.retryAt,
      });
      const updateSet = { articleGenerationStatus: "failed", sourceRetryAt: retryAt };
      if (opportunityStatus) {
        updateSet.sourceRetrievalStatus = opportunityStatus;
        updateSet.sourceRetrievalAttempts = sourceAttempts;
      }
      await NewsOpportunity.updateMany(
        { _id: { $in: opportunityIds }, articleGenerationStatus: { $in: ["processing", "not_started", "failed"] } },
        { $set: updateSet }
      );
      await writeLog({
        runId,
        event: error.name === "SourceRetrievalError" ? "source_retrieval" : "rss_opportunity",
        status: "failed",
        opportunityId: claimed._id,
        message: error.name === "SourceRetrievalError"
          ? "Full-source requirements were not met; no article draft was created."
          : "Draft generation failed.",
        details: { errorType: String(error.name || "Error").slice(0, 80), retryAt },
      });
      await NewsTrend.updateOne({ _id: candidate.trend._id }, { $set: { generationStatus: "failed" } });
    }
  }
};

const verifyDraftClaims = async ({ runId, article, claimVerifier, sources = [], now }) => {
  try {
    let result = await claimVerifier(article, { now, sources });
    const excerptsByUrl = new Map();
    for (const claim of result.claims || []) {
      for (const evidence of claim.evidence || []) {
        if (!evidence.sourceUrl || !evidence.quote) continue;
        if (!excerptsByUrl.has(evidence.sourceUrl)) excerptsByUrl.set(evidence.sourceUrl, new Set());
        excerptsByUrl.get(evidence.sourceUrl).add(evidence.quote);
      }
    }
    const persistedSources = sources.map((source) => {
      const excerpts = [...(excerptsByUrl.get(source.url) || [])];
      return {
        title: source.title,
        publisher: source.publisher,
        url: source.url,
        publishedAt: source.publishedAt,
        retrievedAt: source.retrievedAt,
        retrievalStatus: source.retrievalStatus,
        excerpts,
        text: excerpts.join("\n"),
      };
    });
    if (persistedSources.some((source) => source.text.length > 8000)) {
      result = {
        ...result,
        status: "failed",
        failures: [...result.failures, "Verified excerpts exceeded the safe per-source storage limit."],
      };
    }
    article.sourceEvidence = persistedSources;
    article.claimVerification = {
      status: result.status,
      attempts: Number(article.claimVerification?.attempts || 0) + 1,
      checkedAt: result.checkedAt || now,
      nextRetryAt: null,
      claims: result.claims,
      failures: result.failures,
    };
    if (result.status === "passed") {
      article.sourceVerificationStatus = "verified";
      article.sourceAvailability = "available";
      article.factCheckStatus = "Verified";
      article.factCheckReason = "Automated claim check passed exact, recent, independent source-evidence requirements.";
    } else {
      article.sourceVerificationStatus = "pending";
      article.factCheckStatus = "Developing";
      article.factCheckReason = "Automated claim verification failed; see claim evidence failures.";
    }
    await article.save();
    await writeLog({
      runId,
      event: "claim_verification",
      status: result.status === "passed" ? "completed" : "skipped",
      articleId: article._id,
      opportunityId: article.generatedFromOpportunity,
      message: result.status === "passed"
        ? `All ${result.claims.length} extracted claims have two-source exact evidence.`
        : "One or more claims lacked adequate evidence; the draft remains unpublished.",
      details: { failures: result.failures.slice(0, 20), claimCount: result.claims.length },
    });
  } catch (error) {
    const retry = claimVerificationRetry({
      attempt: article.claimVerification?.attempts,
      now,
      error,
    });
    article.claimVerification = {
      ...article.claimVerification?.toObject?.(),
      ...retry,
      claims: article.claimVerification?.claims || [],
    };
    article.sourceVerificationStatus = "pending";
    article.factCheckStatus = "Developing";
    article.factCheckReason = "Automated claim verification was unavailable; retry is limited and publication is blocked.";
    await article.save();
    await writeLog({
      runId,
      event: "claim_verification",
      status: retry.status === "error" ? "failed" : "failed",
      articleId: article._id,
      opportunityId: article.generatedFromOpportunity,
      message: "Claim verification failed; the article remains unpublished.",
      details: { attempts: retry.attempts, nextRetryAt: retry.nextRetryAt, failures: retry.failures },
    });
  }
};

const publishVerifiedRssDrafts = async (runId, settings, feedStatuses) => {
  if (settings.mode !== "automatic") return;
  const verifiedDrafts = await News.find({
    aiGenerationType: "rss",
    publishStatus: "draft",
    sourceVerificationStatus: "verified",
    factCheckStatus: "Verified",
    "claimVerification.status": "passed",
    category: { $in: settings.allowedCategories },
  }).select("+aiGenerationType +sourceVerificationStatus +sourceAvailability +sourceFeedId +generatedFromOpportunity +qualityScore +sourceEvidence +claimVerification").limit(20);

  for (const article of verifiedDrafts) {
    try {
      const currentSettings = await getNewsAutomationSettings();
      if (!currentSettings.enabled || currentSettings.mode !== "automatic") break;
      if (!article.sourceFeedId || !feedStatuses.some((feed) => feed.id === article.sourceFeedId && feed.state === "available")) {
        article.sourceAvailability = "unavailable";
        await article.save();
        await writeLog({
          runId,
          event: "automatic_publish",
          status: "skipped",
          articleId: article._id,
          opportunityId: article.generatedFromOpportunity,
          message: "RSS source availability could not be confirmed during this run; the draft remains unpublished.",
        });
        continue;
      }
      if (article.sourceAvailability !== "available") {
        article.sourceAvailability = "available";
        await article.save();
      }
      const result = await publishAutomationDraft(article._id, currentSettings);
      await writeLog({
        runId,
        event: "automatic_publish",
        status: result.published ? "published" : "skipped",
        articleId: article._id,
        opportunityId: article.generatedFromOpportunity,
        message: result.published ? "Validated RSS draft published." : "RSS draft remains a draft because validation failed.",
        details: result.published ? { qualityScore: result.qualityScore } : { issues: result.issues },
      });
    } catch (error) {
      await writeLog({
        runId,
        event: "automatic_publish",
        status: "failed",
        articleId: article._id,
        opportunityId: article.generatedFromOpportunity,
        message: "Automatic publication attempt failed; the article was not confirmed as published.",
        details: { errorType: String(error.name || "Error").slice(0, 80) },
      });
    }
  }
};

export const runScheduledNewsAutomation = async ({
  now = new Date(),
  refreshNews = refreshLiveNewsOpportunities,
  refreshTrends = refreshTrendingTopics,
  imageGenerator = generateAndStoreArticleImage,
  claimVerifier = (article, options) => verifyArticleClaims(article, options),
  sourceRetriever = retrieveFullSourceArticle,
  provider,
} = {}) => {
  const snapshot = await NewsAutomationConfig.findOne({ key: "ai-news-automation", enabled: true }).lean();
  if (!snapshot || !snapshot.nextRunAt || new Date(snapshot.nextRunAt) > now) return { skipped: true };

  const nextRunAt = new Date(now.getTime() + snapshot.frequencyMinutes * 60 * 1000);
  const claimed = await NewsAutomationConfig.findOneAndUpdate(
    {
      key: "ai-news-automation",
      enabled: true,
      nextRunAt: { $lte: now },
      $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
    },
    { $set: { nextRunAt, leaseUntil: new Date(now.getTime() + 20 * 60 * 1000), lastRunAt: now } },
    { returnDocument: "after" }
  ).lean();
  if (!claimed) return { skipped: true };

  const runId = randomUUID();
  await writeLog({ runId, event: "automation_run", status: "started", message: "Scheduled RSS processing started." });
  try {
    const refresh = await refreshNews({ now });
    if (!refresh.unavailable) {
      const trendRefresh = await refreshTrends({ now });
      await writeLog({
        runId,
        event: "trend_discovery",
        status: "completed",
        message: `Discovered ${trendRefresh.discoveredCount} fresh search trends; ${trendRefresh.relevantCount} matched target keywords.`,
      });
      for (const trend of trendRefresh.trends) {
        const eligible = trend.topicScore >= 65 && trend.coverageScore >= 100;
        await writeLog({
          runId,
          event: "trending_topic",
          status: eligible ? "completed" : "skipped",
          message: `${eligible ? "Qualified" : "Not qualified"} trend: ${trend.topic} (score ${trend.topicScore}/100).`,
          details: {
            topicScore: trend.topicScore,
            targetKeywords: trend.targetKeywords,
            sourceUrls: trend.relatedSourceUrls.slice(0, 10),
            discoveredAt: trend.discoveredAt,
          },
        });
      }
      await runOpportunityProcessing(runId, refresh.feedStatuses, claimed, provider, trendRefresh.trends, imageGenerator, claimVerifier, sourceRetriever, now);
      await retryClaimVerification(runId, claimVerifier, sourceRetriever, now);
      await publishVerifiedRssDrafts(runId, claimed, refresh.feedStatuses);
    } else {
      await writeLog({ runId, event: "rss_refresh", status: "skipped", message: "All RSS sources were unavailable; no drafts were generated." });
      await retryClaimVerification(runId, claimVerifier, sourceRetriever, now);
    }
    await retryFailedArticleImages(runId, imageGenerator, now);
    await NewsAutomationConfig.updateOne({ key: "ai-news-automation" }, { $set: { lastRunStatus: "completed" } });
    await writeLog({ runId, event: "automation_run", status: "completed", message: "Scheduled RSS processing completed." });
    return { skipped: false, unavailable: Boolean(refresh.unavailable), runId };
  } catch (error) {
    await NewsAutomationConfig.updateOne({ key: "ai-news-automation" }, { $set: { lastRunStatus: "failed" } });
    await writeLog({
      runId,
      event: "automation_run",
      status: "failed",
      message: "Scheduled RSS processing failed.",
      details: { errorType: String(error.name || "Error").slice(0, 80) },
    });
    throw error;
  } finally {
    await NewsAutomationConfig.updateOne(
      { key: "ai-news-automation", leaseUntil: claimed.leaseUntil },
      { $set: { leaseUntil: null } }
    );
  }
};

export const listNewsAutomationLogs = async (limit = 50) =>
  NewsAutomationLog.find().sort({ createdAt: -1 }).limit(Math.min(100, Math.max(1, limit))).lean();
