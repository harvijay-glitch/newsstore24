import test from "node:test";
import assert from "node:assert/strict";
import News from "../models/News.js";
import NewsOpportunity from "../models/NewsOpportunity.js";
import NewsTrend from "../models/NewsTrend.js";
import NewsAutomationConfig from "../models/NewsAutomationConfig.js";
import NewsAutomationLog from "../models/NewsAutomationLog.js";
import { initialSeoKeywords } from "../data/seoKeywords.js";
import { getNewsArticle, getNewsSitemap } from "../controllers/newsController.js";
import { generateAndStoreArticleImage } from "../services/aiImageService.js";
import { extractMaterialClaims } from "../services/claimVerificationService.js";
import { refreshTrendingTopics } from "../services/trendingTopicsService.js";
import { runScheduledNewsAutomation } from "../services/newsAutomationService.js";

const makeQuery = (result) => ({
  sort() { return this; },
  select() { return this; },
  limit() { return this; },
  lean() { return Promise.resolve(result); },
  then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
});

const makeResponse = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
  type(value) { this.contentType = value; return this; },
  send(body) { this.body = body; return this; },
});

const opportunityFixture = ({ id, publisher, feedId, sourceUrl, publishedAt }) => ({
  _id: id,
  title: "Federal Reserve interest rate decision announced",
  publisher,
  sourceUrl,
  sourceSummary: `${publisher} reports the Federal Reserve interest rate decision and describes the confirmed policy announcement for this test.`,
  feedId,
  publishedAt,
  fetchedAt: publishedAt,
  category: "Finance",
  matchedKeywords: [{ keyword: "federal reserve news", relevanceScore: 90 }],
  primaryKeyword: "federal reserve news",
  secondaryKeywords: [],
  relevanceScore: 90,
  opportunityScore: 90,
  opportunityLevel: "High opportunity",
  editorialReason: "A fresh story matching the target audience.",
  matchingArticles: [],
  suggestedAction: "consider_new_coverage",
  status: "new",
  articleGenerationStatus: "not_started",
  generatedArticleIds: [],
});

test("mocked staging pipeline discovers, drafts, images, safely publishes a verified fixture, renders and lists sitemap", async (t) => {
  const now = new Date("2026-11-04T06:00:00.000Z");
  const previousPublicSiteUrl = process.env.PUBLIC_SITE_URL;
  process.env.PUBLIC_SITE_URL = "https://staging-site.example";
  t.after(() => {
    if (previousPublicSiteUrl === undefined) delete process.env.PUBLIC_SITE_URL;
    else process.env.PUBLIC_SITE_URL = previousPublicSiteUrl;
  });

  const settings = {
    key: "ai-news-automation",
    enabled: true,
    mode: "automatic",
    frequencyMinutes: 60,
    allowedCategories: ["Finance"],
    minimumQualityScore: 85,
    requireSourceVerification: true,
    requireSeoMetadata: true,
    requireArticleCompleteness: true,
    nextRunAt: new Date(now.getTime() - 1000),
    leaseUntil: null,
  };
  const opportunities = [
    opportunityFixture({
      id: "opportunity-bbc",
      publisher: "BBC News",
      feedId: "bbc-business",
      sourceUrl: "https://www.bbc.co.uk/news/business/fed-example",
      publishedAt: new Date(now.getTime() - 5 * 60 * 1000),
    }),
    opportunityFixture({
      id: "opportunity-cnbc",
      publisher: "CNBC",
      feedId: "cnbc-us",
      sourceUrl: "https://www.cnbc.com/2026/11/04/fed-example.html",
      publishedAt: new Date(now.getTime() - 4 * 60 * 1000),
    }),
  ];
  const automationLogs = [];
  const generatedDrafts = [];
  const trendUpdates = [];
  const opportunityUpdates = [];
  let publishedArticle;
  let providerCalls = 0;
  let storedImageBytes;

  const completeBody = Array.from({ length: 420 }, (_, index) => `reporting${index}`).join(" ");
  const verifiedArticle = new News({
    title: "Verified staging report on a Federal Reserve decision",
    description: "A detailed staging-only article summary describing the confirmed policy decision and its context for readers.",
    content: completeBody,
    url: "https://staging-site.example/article/verified-staging-federal-reserve",
    slug: "verified-staging-federal-reserve",
    source: "NewsStore24 Original Draft",
    sourceUrls: [opportunities[0].sourceUrl],
    sourceFeedId: "bbc-business",
    sourceAvailability: "available",
    sourceVerificationStatus: "verified",
    aiGenerationType: "rss",
    seoTitle: "Verified Federal Reserve decision update",
    metaDescription: "A verified staging update about the Federal Reserve decision, with source attribution and context for readers.",
    primaryKeyword: "federal reserve news",
    category: "Finance",
    publishStatus: "draft",
    aiStatus: "completed",
    factCheckStatus: "Verified",
    generatedImageUrl: "/api/news/image/mock-staging-image",
    generatedImageAlt: "Editorial cover image for the verified staging report",
    generatedImageStatus: "completed",
    sourceEvidence: [
      {
        publisher: "BBC News",
        url: opportunities[0].sourceUrl,
        publishedAt: opportunities[0].publishedAt,
        retrievedAt: now,
        retrievalStatus: "available",
        text: "",
      },
      {
        publisher: "CNBC",
        url: opportunities[1].sourceUrl,
        publishedAt: opportunities[1].publishedAt,
        retrievedAt: now,
        retrievalStatus: "available",
        text: "",
      },
    ],
  });
  const verifiedClaims = extractMaterialClaims(verifiedArticle);
  for (const source of verifiedArticle.sourceEvidence) {
    source.text = verifiedClaims.join(" ");
  }
  verifiedArticle.claimVerification = {
    status: "passed",
    attempts: 1,
    checkedAt: now,
    claims: verifiedClaims.map((claim) => ({
      text: claim,
      status: "supported",
      failures: [],
      evidence: verifiedArticle.sourceEvidence.map((source) => ({
        sourceUrl: source.url,
        publisher: source.publisher,
        quote: claim,
        publishedAt: source.publishedAt,
        retrievedAt: source.retrievedAt,
        stance: "supports",
      })),
    })),
    failures: [],
  };

  t.mock.method(NewsAutomationConfig, "findOne", () => makeQuery(settings));
  t.mock.method(NewsAutomationConfig, "findOneAndUpdate", () => makeQuery(settings));
  t.mock.method(NewsAutomationConfig, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(NewsAutomationLog, "create", async (entry) => {
    automationLogs.push(entry);
    return entry;
  });
  t.mock.method(NewsOpportunity, "find", () => makeQuery(opportunities));
  t.mock.method(NewsOpportunity, "findOneAndUpdate", async () => opportunities[0]);
  t.mock.method(NewsOpportunity, "updateOne", async (_filter, update) => {
    opportunityUpdates.push(update);
    return { modifiedCount: 1 };
  });
  t.mock.method(NewsOpportunity, "updateMany", async (_filter, update) => {
    opportunityUpdates.push(update);
    return { modifiedCount: 1 };
  });
  t.mock.method(NewsTrend, "findOneAndUpdate", async (filter, update) => ({
    _id: "staging-trend",
    trendKey: filter.trendKey,
    generationStatus: "candidate",
    ...update.$set,
  }));
  t.mock.method(NewsTrend, "updateOne", async (filter, update) => {
    trendUpdates.push({ filter, update });
    return { modifiedCount: 1 };
  });
  t.mock.method(News.prototype, "save", async function saveDraft() {
    if (!generatedDrafts.includes(this)) generatedDrafts.push(this);
    return this;
  });
  t.mock.method(News, "find", (filter) => {
    if (filter.generatedImageStatus === "failed") return makeQuery([]);
    if (filter.aiGenerationType === "rss" && filter.publishStatus === "draft") {
      return makeQuery([verifiedArticle]);
    }
    if (filter.publishStatus === "published") return makeQuery(publishedArticle ? [publishedArticle] : []);
    return makeQuery([]);
  });
  t.mock.method(News, "findById", () => ({
    select: async () => verifiedArticle,
  }));
  t.mock.method(News, "findOne", () => makeQuery(publishedArticle?.toObject() || null));
  t.mock.method(News, "updateOne", async (filter, update) => {
    if (String(filter._id) === String(verifiedArticle._id) && update.$set?.publishStatus === "published") {
      verifiedArticle.publishStatus = "published";
      verifiedArticle.publishedAt = update.$set.publishedAt;
      publishedArticle = verifiedArticle;
      return { modifiedCount: 1 };
    }
    if (String(filter._id) === String(verifiedArticle._id) && update.$inc?.views) {
      verifiedArticle.views += update.$inc.views;
    }
    return { modifiedCount: 1 };
  });

  const rssXml = `<rss><channel><item>
    <title>Federal Reserve rate decision</title>
    <ht:approx_traffic>20K+</ht:approx_traffic>
    <pubDate>${new Date(now.getTime() - 3 * 60 * 1000).toUTCString()}</pubDate>
    <ht:news_item><ht:news_item_title>Federal Reserve interest rate decision announced</ht:news_item_title>
      <ht:news_item_url>https://www.bbc.co.uk/news/business/fed-example</ht:news_item_url></ht:news_item>
    <ht:news_item><ht:news_item_title>Federal Reserve interest rate decision announced</ht:news_item_title>
      <ht:news_item_url>https://www.cnbc.com/2026/11/04/fed-example.html</ht:news_item_url></ht:news_item>
  </item></channel></rss>`;
  const refreshTrends = (options) => refreshTrendingTopics({
    ...options,
    fetchFeed: async () => rssXml,
    loadKeywords: async () => initialSeoKeywords,
    loadOpportunities: async () => opportunities,
  });
  const aiProvider = async (prompt) => {
    providerCalls += 1;
    assert.match(prompt, /BBC News/);
    assert.match(prompt, /CNBC/);
    return {
      title: "A source-grounded staging report on Federal Reserve policy",
      summary: "A source-grounded staging summary with clearly attributed information and facts that require editor verification.",
      content: completeBody,
      seoTitle: "Federal Reserve policy update",
      metaDescription: "A source-grounded staging report with source links, context, and a clear reminder that editorial verification is required.",
      suggestedKeywords: ["federal reserve news"],
      unverifiableItems: ["The article requires human fact verification before publication."],
    };
  };
  const imageGenerator = async (article) => {
    const result = await generateAndStoreArticleImage(article, {
      apiKey: "mock-test-key",
      requestImage: async (_url, requestBody) => {
        assert.match(requestBody.prompt, /Federal Reserve/);
        return { data: { data: [{ b64_json: "c3RhZ2luZy1pbWFnZQ==" }] } };
      },
      storeImage: async ({ bytes }) => {
        storedImageBytes = bytes;
        return "mock-staging-image";
      },
    });
    if (result.status === "completed") {
      article.generatedImageUrl = result.generatedImageUrl;
      article.generatedImageAlt = `Editorial cover image for ${article.title}`;
    }
    return result;
  };

  const run = await runScheduledNewsAutomation({
    now,
    refreshNews: async () => ({
      unavailable: false,
      feedStatuses: [
        { id: "bbc-business", state: "available" },
        { id: "cnbc-us", state: "available" },
      ],
    }),
    refreshTrends,
    imageGenerator,
    claimVerifier: async () => ({
      status: "failed",
      checkedAt: now,
      claims: [{ text: "Unsupported staging claim", status: "failed", evidence: [], failures: ["No exact excerpts."] }],
      failures: ["Generated draft claims are not directly supported by the mock summaries."],
    }),
    sourceRetriever: async (url, { publisher, publishedAt }) => ({
      status: "available",
      url,
      publisher,
      publishedAt,
      retrievedAt: now,
      text: `${opportunityFixture({ id: "fixture", publisher, feedId: "fixture", sourceUrl: url, publishedAt }).sourceSummary} Full source article text for isolated staging verification, including context and reported details. `.repeat(8),
    }),
    provider: aiProvider,
  });

  assert.equal(run.skipped, false);
  assert.equal(providerCalls, 1, "duplicate publisher opportunities should result in one generated draft");
  assert.equal(generatedDrafts.length, 1);
  assert.equal(generatedDrafts[0].publishStatus, "draft");
  assert.equal(generatedDrafts[0].sourceVerificationStatus, "pending");
  assert.equal(generatedDrafts[0].claimVerification.status, "failed");
  assert.equal(generatedDrafts[0].sourceUrls.length, 2);
  assert.ok(generatedDrafts[0].sourceEvidence.every((source) => source.retrievalStatus === "available" && source.retrievedAt));
  assert.ok(generatedDrafts[0].sourceEvidence.every((source) => !source.text.includes("Full source article text")));
  assert.ok(generatedDrafts[0].seoTitle);
  assert.ok(generatedDrafts[0].metaDescription);
  assert.equal(generatedDrafts[0].generatedImageAlt, "Editorial cover image for A source-grounded staging report on Federal Reserve policy");
  assert.equal(storedImageBytes.toString(), "staging-image");
  assert.ok(trendUpdates.some(({ update }) => update.$set.generationStatus === "drafted"));
  assert.ok(opportunityUpdates.length >= 2);
  assert.ok(automationLogs.some((entry) => entry.event === "trend_discovery"));
  assert.ok(automationLogs.some((entry) => entry.event === "article_image" && entry.status === "completed"));
  assert.equal(verifiedArticle.publishStatus, "published", "only the already verified, complete test fixture may auto-publish");
  assert.equal(generatedDrafts[0].publishStatus, "draft", "the newly generated unverified article must stay unpublished");
  assert.ok(automationLogs.some((entry) => entry.event === "automatic_publish" && entry.status === "published"));

  const articleResponse = makeResponse();
  await getNewsArticle({ params: { id: verifiedArticle.slug } }, articleResponse);
  assert.equal(articleResponse.statusCode, 200);
  assert.equal(articleResponse.body.article.generatedImageAlt, verifiedArticle.generatedImageAlt);

  const sitemapResponse = makeResponse();
  await getNewsSitemap({}, sitemapResponse);
  assert.equal(sitemapResponse.contentType, "application/xml");
  assert.match(sitemapResponse.body, /https:\/\/staging-site\.example\/article\/verified-staging-federal-reserve/);
  assert.doesNotMatch(sitemapResponse.body, /newsstore24\.com/);
});
