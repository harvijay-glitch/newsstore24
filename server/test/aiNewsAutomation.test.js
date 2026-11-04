import test from "node:test";
import assert from "node:assert/strict";
import News from "../models/News.js";
import NewsOpportunity from "../models/NewsOpportunity.js";
import NewsAutomationConfig from "../models/NewsAutomationConfig.js";
import SeoKeyword from "../models/SeoKeyword.js";
import { initialSeoKeywords } from "../data/seoKeywords.js";
import {
  createOpportunityArticleDraft,
  createArticleRewriteDraft,
  generateOriginalNewsDraft,
  getArticleQualityScore,
  publishAutomationDraft,
  validateAutomaticPublish,
} from "../services/aiNewsService.js";
import { AUTOMATION_DEFAULTS } from "../services/newsAutomationService.js";
import {
  createAiNewsDraftHandler,
  generateOpportunityNewsDraft,
} from "../controllers/aiNewsController.js";

const settings = {
  enabled: true,
  mode: "automatic",
  allowedCategories: ["World"],
  minimumQualityScore: 85,
  requireSourceVerification: true,
  requireSeoMetadata: true,
  requireArticleCompleteness: true,
};
const completeDraft = () => ({
  title: "A verified development in international policy",
  description: "A sufficiently detailed summary of the verified development and the context readers need to understand it.",
  content: Array.from({ length: 400 }, (_, index) => `reporting${index}`).join(" "),
  seoTitle: "Verified international policy development",
  metaDescription: "A verified update with context, attribution, and details for readers following international policy developments.",
  primaryKeyword: "international policy news",
  sourceUrls: ["https://www.bbc.co.uk/news/world-example"],
  sourceAvailability: "available",
  sourceVerificationStatus: "verified",
  factCheckStatus: "Verified",
  category: "World",
  publishStatus: "draft",
});

test("AI publishing automation defaults off in manual approval mode", () => {
  const config = new NewsAutomationConfig();
  assert.equal(config.enabled, false);
  assert.equal(config.mode, "manual");
  assert.equal(AUTOMATION_DEFAULTS.enabled, false);
  assert.equal(AUTOMATION_DEFAULTS.mode, "manual");
});

test("automatic publishing passes only when every required validation gate passes", () => {
  const article = completeDraft();
  assert.equal(getArticleQualityScore(article), 100);
  assert.deepEqual(validateAutomaticPublish(article, settings).issues, []);
  assert.equal(validateAutomaticPublish(article, settings).allowed, true);

  const rssWithoutImage = { ...article, aiGenerationType: "rss" };
  assert.equal(validateAutomaticPublish(rssWithoutImage, settings).allowed, false);
  assert.ok(validateAutomaticPublish(rssWithoutImage, settings).issues.some((issue) => /cover image/i.test(issue)));

  const rssWithoutClaimEvidence = {
    ...article,
    aiGenerationType: "rss",
    generatedImageUrl: "/api/news/image/test",
    generatedImageAlt: "An illustrative image for the article",
    generatedImageStatus: "completed",
    claimVerification: {
      status: "passed",
      claims: [{ text: article.description, status: "supported", evidence: [] }],
      failures: [],
    },
  };
  const claimGateFailure = validateAutomaticPublish(rssWithoutClaimEvidence, settings);
  assert.equal(claimGateFailure.allowed, false);
  assert.ok(claimGateFailure.issues.some((issue) => /claim|evidence/i.test(issue)));

  const unverified = { ...article, sourceVerificationStatus: "pending", factCheckStatus: "Developing" };
  const verificationFailure = validateAutomaticPublish(unverified, settings);
  assert.equal(verificationFailure.allowed, false);
  assert.ok(verificationFailure.issues.some((issue) => /verification/i.test(issue)));

  const badSource = { ...article, sourceUrls: ["https://example.com/article"] };
  assert.equal(validateAutomaticPublish(badSource, settings).allowed, false);

  const incomplete = { ...article, content: "too short", metaDescription: "" };
  assert.equal(validateAutomaticPublish(incomplete, settings).allowed, false);
});

test("manual mode, disabled automation, and disallowed categories cannot publish", () => {
  const article = completeDraft();
  assert.equal(validateAutomaticPublish(article, { ...settings, enabled: false }).allowed, false);
  assert.equal(validateAutomaticPublish(article, { ...settings, mode: "manual" }).allowed, false);
  assert.equal(validateAutomaticPublish(article, { ...settings, allowedCategories: ["Business"] }).allowed, false);
});

test("generated article model defaults remain draft and unverified", () => {
  const article = new News({ title: "A generated draft", url: "https://www.newsstore24.com/article/test" });
  assert.equal(article.publishStatus, "draft");
  assert.equal(article.sourceVerificationStatus, "pending");
  assert.equal(article.sourceAvailability, "unknown");
  for (const field of ["sourceEvidence", "claimVerification", "sourceVerificationStatus", "sourceAvailability", "sourceFeedId", "aiGenerationType", "generatedFromOpportunity", "generationWarnings", "qualityScore"]) {
    assert.equal(News.schema.path(field).options.select, false, `${field} should not be exposed in public news queries`);
  }
});

test("AI writer saves source-grounded output as a safe, attributed draft", async (t) => {
  t.mock.method(SeoKeyword, "find", () => ({ lean: async () => [] }));
  t.mock.method(News.prototype, "save", async function saveDraft() { return this; });
  const body = `${Array.from({ length: 620 }, (_, index) => `reporting${index}`).join(" ")} <script>alert(1)</script>`;
  const provider = async () => ({
    title: "A source-grounded news development for readers",
    summary: "A factual summary supported by the source notes and requiring an editor to verify every claim.",
    content: body,
    seoTitle: "Source-grounded news development",
    metaDescription: "A source-grounded report with context that must be checked against the linked original publisher before publication.",
    suggestedKeywords: ["target keyword"],
    unverifiableItems: ["One detail needs independent confirmation."],
  });
  const keyword = initialSeoKeywords[0];
  const draft = await generateOriginalNewsDraft({
    topic: "A source-grounded development",
    primaryKeyword: keyword.keyword,
    sourceMaterial: [{ title: "Original report", publisher: "Publisher", url: "https://example.com/report", notes: "The supplied verified notes for this editorial test." }],
    length: "medium",
    tone: "neutral",
  }, { provider });

  assert.equal(draft.publishStatus, "draft");
  assert.equal(draft.sourceVerificationStatus, "pending");
  assert.equal(draft.factCheckStatus, "Developing");
  assert.equal(draft.aiGenerationType, "writer");
  assert.deepEqual(draft.sourceUrls, ["https://example.com/report"]);
  assert.match(draft.content, /&lt;script&gt;/);
  assert.doesNotMatch(draft.content, /<script>/);
  assert.match(draft.content, /https:\/\/example\.com\/report/);
});

test("generation retries with the same idempotency key reuse the existing writer and rewrite drafts", async (t) => {
  const savedWriter = { _id: "saved-writer-draft", publishStatus: "draft" };
  const savedRewrite = { _id: "saved-rewrite-draft", publishStatus: "draft" };
  const existingByKey = new Map([
    ["writer-request", savedWriter],
    ["rewrite-request", savedRewrite],
  ]);
  t.mock.method(SeoKeyword, "find", () => ({ lean: async () => [] }));
  t.mock.method(News, "findOne", (query) => ({
    select() { return this; },
    lean: async () => existingByKey.get(query.generationRequestKey) || null,
  }));
  t.mock.method(News, "findById", () => ({
    select: () => ({ lean: async () => ({
      _id: new News()._id,
      source: "",
      url: "https://www.newsstore24.com/article/original",
    }) }),
  }));

  const writerDraft = await generateOriginalNewsDraft({
    topic: "A source-grounded development",
    primaryKeyword: initialSeoKeywords[0].keyword,
    sourceMaterial: [{ title: "Original report", publisher: "Publisher", url: "https://example.com/report", notes: "Verified source notes for this safe retry test." }],
  }, {
    idempotencyKey: "writer-request",
    provider: async () => assert.fail("a retry must not call the AI provider again"),
  });
  const rewriteDraft = await createArticleRewriteDraft({
    articleId: new News()._id.toString(),
    focus: ["readability"],
  }, {
    idempotencyKey: "rewrite-request",
    provider: async () => assert.fail("a rewrite retry must not call the AI provider again"),
  });

  assert.equal(writerDraft, savedWriter);
  assert.equal(rewriteDraft, savedRewrite);
  assert.equal(News.schema.path("generationRequestKey").options.unique, true);
});

test("rewriting creates a separate revision and leaves the original unchanged", async (t) => {
  const id = new News()._id;
  const original = {
    _id: id,
    title: "Original NewsStore24 report",
    description: "An original summary that remains unchanged after a revision is requested.",
    content: "Original body and reporting details.",
    seoTitle: "Original SEO title",
    metaDescription: "Original metadata description.",
    primaryKeyword: initialSeoKeywords[0].keyword,
    secondaryKeywords: [],
    category: "World",
    source: "",
    sourceUrls: [],
    sourceReferences: [],
    sourceAvailability: "unknown",
  };
  t.mock.method(News, "findById", () => ({ select: () => ({ lean: async () => original }) }));
  t.mock.method(News.prototype, "save", async function saveDraft() { return this; });
  const provider = async () => ({
    title: "Revised NewsStore24 report with clearer structure",
    summary: "A revised summary that preserves the original meaning and remains subject to human review.",
    content: Array.from({ length: 140 }, (_, index) => `revision${index}`).join(" "),
    seoTitle: "Revised report title",
    metaDescription: "A revised description that remains accurate to the original NewsStore24 report and should be checked before use.",
    suggestedKeywords: [],
    unverifiableItems: [],
  });

  const revision = await createArticleRewriteDraft({
    articleId: id.toString(),
    focus: ["readability", "seo"],
    length: "short",
    tone: "neutral",
  }, { provider });

  assert.equal(revision.publishStatus, "draft");
  assert.equal(revision.aiGenerationType, "rewrite");
  assert.equal(revision.revisionOf.toString(), id.toString());
  assert.equal(original.title, "Original NewsStore24 report");
  assert.equal(original.content, "Original body and reporting details.");
});

test("publisher-authored articles cannot be rewritten", async (t) => {
  const original = {
    _id: new News()._id,
    source: "BBC News",
    url: "https://bbc.co.uk/news/story",
  };
  t.mock.method(News, "findById", () => ({ select: () => ({ lean: async () => original }) }));
  await assert.rejects(
    createArticleRewriteDraft({ articleId: original._id.toString(), focus: ["readability"] }, { provider: async () => assert.fail("provider must not be called") }),
    /Only NewsStore24-authored content/
  );
});

test("opportunity article generation links an attributed result as an unpublished draft", async (t) => {
  t.mock.method(News.prototype, "save", async function saveDraft() { return this; });
  const opportunity = {
    _id: new NewsOpportunity()._id,
    title: "A recent international policy development",
    publisher: "BBC News",
    sourceUrl: "https://www.bbc.co.uk/news/world-example",
    sourceSummary: "A short source summary with enough factual context to establish the main reported development for this editorial draft.",
    fullText: "Accessible full publisher article text. ".repeat(20),
    retrievalStatus: "available",
    retrievedAt: new Date(),
    publishedAt: new Date(),
    primaryKeyword: initialSeoKeywords[0].keyword,
    secondaryKeywords: [],
    matchedKeywords: [{ keyword: initialSeoKeywords[0].keyword }],
    editorialReason: "The story matches the target keyword.",
    category: "World",
  };
  const provider = async (prompt) => {
    assert.match(prompt, /Accessible full publisher article text/);
    assert.match(prompt, /Accessible independent publisher article text/);
    assert.doesNotMatch(prompt, /Feed summary:/);
    return {
    title: "Research draft based on an international policy story",
    summary: "A clearly provisional summary based on the RSS headline and short feed description.",
    content: Array.from({ length: 140 }, (_, index) => `research${index}`).join(" "),
    seoTitle: "International policy story research draft",
    metaDescription: "A provisional research draft based on an attributed RSS story and awaiting human source and fact verification.",
    suggestedKeywords: [],
    unverifiableItems: ["Confirm additional details with the publisher."],
    };
  };

  const draft = await createOpportunityArticleDraft(opportunity, {
    generationType: "rss",
    sourceAvailable: true,
    supportingOpportunities: [{
      _id: new NewsOpportunity()._id,
      title: "Independent coverage of the policy development",
      publisher: "CNBC",
      sourceUrl: "https://www.cnbc.com/2026/11/04/policy-example.html",
      sourceSummary: "An independent source summary with enough factual context to establish the reported development.",
      fullText: "Accessible independent publisher article text. ".repeat(20),
      retrievalStatus: "available",
      retrievedAt: new Date(),
      publishedAt: new Date(),
    }],
    provider,
  });

  assert.equal(draft.publishStatus, "draft");
  assert.equal(draft.aiGenerationType, "rss");
  assert.equal(draft.generatedFromOpportunity.toString(), opportunity._id.toString());
  assert.equal(draft.sourceAvailability, "available");
  assert.equal(draft.sourceVerificationStatus, "pending");
  assert.match(draft.content, /bbc\.co\.uk\/news\/world-example/);
});

test("opportunity generation refuses a duplicate unless a new draft is explicitly requested", async (t) => {
  const articleId = new News()._id;
  const opportunity = {
    _id: new NewsOpportunity()._id,
    title: "Duplicate opportunity test",
    primaryKeyword: initialSeoKeywords[0].keyword,
    publishedAt: new Date(),
    opportunityScore: 80,
    articleGenerationStatus: "generated",
    generatedArticleIds: [articleId],
  };
  t.mock.method(NewsOpportunity, "findById", async () => opportunity);
  t.mock.method(NewsOpportunity, "find", () => ({ lean: async () => [opportunity] }));
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  await generateOpportunityNewsDraft({
    params: { id: opportunity._id.toString() },
    body: {},
    user: {},
  }, response);

  assert.equal(response.statusCode, 409);
  assert.deepEqual(response.body.articleIds, [articleId]);
});

test("automatic publication persists only a draft that passes current settings and article gates", async (t) => {
  const article = new News(completeDraft());
  article._id = new News()._id;
  article.__v = 0;
  t.mock.method(News, "findById", () => ({ select: async () => article }));
  t.mock.method(NewsAutomationConfig, "findOne", () => ({ lean: async () => settings }));
  let update;
  t.mock.method(News, "updateOne", async (_filter, updateDocument) => {
    update = updateDocument;
    return { modifiedCount: 1 };
  });

  const result = await publishAutomationDraft(article._id, settings);

  assert.equal(result.published, true);
  assert.equal(update.$set.publishStatus, "published");
  assert.ok(update.$set.publishedAt instanceof Date);
});

test("saved original and rewrite drafts remain successful responses when audit logging fails", async (t) => {
  t.mock.method(console, "error", () => {});

  for (const workflow of [
    {
      label: "original",
      auditAction: "content.ai_draft.generate",
      auditFailureMessage: "The draft was saved, but its audit record could not be written.",
      successMessage: "AI-assisted article saved as a draft.",
    },
    {
      label: "rewrite",
      auditAction: "content.ai_rewrite.create_revision",
      auditFailureMessage: "The revision draft was saved, but its audit record could not be written.",
      successMessage: "A separate revision draft was created.",
    },
  ]) {
    const savedDraft = { _id: `${workflow.label}-draft-id`, title: "Persisted draft" };
    const handler = createAiNewsDraftHandler({
      generateDraft: async (input) => {
        assert.equal(input.createdBy, "admin-id");
        return savedDraft;
      },
      auditAction: workflow.auditAction,
      auditDetails: () => ({}),
      successMessage: workflow.successMessage,
      auditFailureMessage: workflow.auditFailureMessage,
      failureLogMessage: `${workflow.label} generation failed`,
      generationFailureMessage: "Generation failed.",
      auditWriter: async () => { throw new Error("audit database unavailable"); },
    });
    const response = {
      statusCode: null,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };

    await handler({ body: {}, user: { _id: "admin-id" } }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(response.body.success, true);
    assert.equal(response.body.auditLogged, false);
    assert.equal(response.body.news, savedDraft);
    assert.match(response.body.message, /saved/);
    assert.match(response.body.message, /Retrying this request will reuse draft/);
  }
});
