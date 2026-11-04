import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import News from "../models/News.js";
import DailyNewsProcessing from "../models/DailyNewsProcessing.js";
import { fetchAndSaveNews } from "../services/newsService.js";
import { generatePendingAISummaries } from "../services/aiWorker.js";
import { isLegacyNewsImporterEnabled, registerNewsSchedulers } from "../services/newsScheduler.js";

const makeQuery = (result) => ({
  sort() { return this; },
  select() { return this; },
  limit() { return this; },
  lean() { return Promise.resolve(result); },
  then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
});

const quietLogs = (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
};

test("NEWS_IMPORTER_ENABLED false disables only the legacy importer; unset keeps it enabled", async () => {
  assert.equal(isLegacyNewsImporterEnabled("false"), false);
  assert.equal(isLegacyNewsImporterEnabled(undefined), true);

  for (const [importerEnabled, expectedLegacyRuns, expectedIntervals] of [
    [false, 0, [60_000]],
    [isLegacyNewsImporterEnabled(undefined), 1, [90 * 60 * 1000, 60_000]],
  ]) {
    const calls = { legacy: [], automation: 0, intervals: [] };
    const scheduled = [];
    registerNewsSchedulers({
      importerEnabled,
      refreshAllNews: async (category) => calls.legacy.push(category),
      runScheduledNewsAutomation: async () => { calls.automation += 1; },
      schedule: (callback, interval) => {
        scheduled.push(callback);
        calls.intervals.push(interval);
      },
      log: () => {},
      onError: () => {},
    });
    await Promise.resolve();

    assert.equal(calls.legacy.length, expectedLegacyRuns);
    assert.equal(calls.automation, 1, "AI automation runs immediately regardless of the importer flag");
    assert.deepEqual(calls.intervals, expectedIntervals);
    if (importerEnabled) {
      scheduled[0]();
      scheduled[1]();
      await Promise.resolve();
      assert.deepEqual(calls.legacy, ["general", "world"]);
      assert.equal(calls.automation, 2);
    } else {
      scheduled[0]();
      await Promise.resolve();
      assert.equal(calls.legacy.length, 0);
      assert.equal(calls.automation, 2);
    }
  }
});

test("GNews importer deduplicates existing stories, saves one new draft, and invokes no live services", async (t) => {
  quietLogs(t);
  const saved = [];
  const lookupFilters = [];
  const aiWorkerCalls = [];
  const articles = [
    {
      title: "Existing market story",
      description: "An already stored market report.",
      content: "The original report text.",
      url: "https://publisher.example/existing",
      source: { name: "Mock Publisher" },
      publishedAt: new Date("2026-11-04T11:00:00.000Z"),
    },
    {
      title: "A distinct new market report",
      description: "A separate report with original mock source material.",
      content: "The supplied GNews test article body.",
      url: "https://publisher.example/new",
      source: { name: "Mock Publisher" },
      publishedAt: new Date("2026-11-04T11:05:00.000Z"),
    },
    {
      title: "A third story should not be imported",
      description: "Only one article is permitted per invocation.",
      content: "This item should never be examined.",
      url: "https://publisher.example/third",
      source: { name: "Mock Publisher" },
      publishedAt: new Date("2026-11-04T11:10:00.000Z"),
    },
  ];

  t.mock.method(axios, "get", async (url, config) => {
    assert.equal(url, "https://gnews.io/api/v4/top-headlines");
    assert.equal(config.params.category, "general");
    assert.equal(config.params.country, "in");
    return { data: { articles } };
  });
  t.mock.method(News, "find", (filter) => {
    if (filter.createdAt || filter.aiImportance || filter.factCheckStatus || filter.trendingBadge) return makeQuery([]);
    if (filter.publishedAt) return makeQuery([]);
    return makeQuery([]);
  });
  t.mock.method(News, "findOne", async (filter) => {
    lookupFilters.push(filter);
    return filter.$or.some((candidate) => candidate.url === articles[0].url)
      ? { _id: "existing-story" }
      : null;
  });
  t.mock.method(News, "create", async (article) => {
    saved.push(article);
    return { ...article, _id: "new-story-id" };
  });
  t.mock.method(News, "findByIdAndUpdate", async () => ({ modifiedCount: 0 }));
  t.mock.method(DailyNewsProcessing, "findOne", () => makeQuery(null));
  t.mock.method(DailyNewsProcessing, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(DailyNewsProcessing, "findOneAndUpdate", async () => ({ importedCount: 1 }));

  await fetchAndSaveNews("general", true, {
    runAiSummaries: async (ids, processingDate) => {
      aiWorkerCalls.push({ ids, processingDate });
      return { completed: 1, failed: 0 };
    },
    postToSocial: async () => null,
  });

  assert.equal(lookupFilters.length, 2, "the existing URL is skipped and the next unique story is considered");
  assert.equal(saved.length, 1, "only one story is saved by an importer invocation");
  assert.equal(saved[0].url, articles[1].url);
  assert.equal(saved[0].publishStatus, "draft");
  assert.equal(saved[0].aiStatus, "pending");
  assert.equal(saved[0].source, "Mock Publisher");
  assert.equal(aiWorkerCalls.length, 1);
  assert.deepEqual(aiWorkerCalls[0].ids, ["new-story-id"], "only IDs created during this invocation are sent to the AI worker");
  assert.match(aiWorkerCalls[0].processingDate, /^\d{4}-\d{2}-\d{2}$/);
});

test("GNews daily quota prevents provider and AI calls", async (t) => {
  quietLogs(t);
  let aiCalls = 0;
  t.mock.method(axios, "get", async () => {
    throw new Error("GNews must not be called after the daily quota is reached.");
  });
  t.mock.method(News, "find", () => makeQuery([]));
  t.mock.method(DailyNewsProcessing, "findOne", () => makeQuery({ importedCount: 10 }));

  await fetchAndSaveNews("general", true, {
    runAiSummaries: async () => { aiCalls += 1; return { completed: 0, failed: 0 }; },
  });

  assert.equal(aiCalls, 0);
});

test("GNews persistent interval gate prevents a second save during the cooldown", async (t) => {
  quietLogs(t);
  const article = {
    title: "A story inside the importer cooldown",
    description: "A mocked article used to verify the persistent import interval gate.",
    content: "No real provider is contacted by this fixture.",
    url: "https://publisher.example/cooldown",
    source: { name: "Mock Publisher" },
    publishedAt: new Date("2026-11-04T11:00:00.000Z"),
  };
  let savedCount = 0;
  t.mock.method(axios, "get", async () => ({ data: { articles: [article] } }));
  t.mock.method(News, "find", (filter) => filter.publishedAt ? makeQuery([]) : makeQuery([]));
  t.mock.method(News, "findOne", async () => null);
  t.mock.method(News, "create", async () => {
    savedCount += 1;
    return { _id: "unexpected-story" };
  });
  t.mock.method(News, "findByIdAndUpdate", async () => ({ modifiedCount: 0 }));
  t.mock.method(DailyNewsProcessing, "findOne", () => makeQuery(null));
  t.mock.method(DailyNewsProcessing, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(DailyNewsProcessing, "findOneAndUpdate", async () => null);

  await fetchAndSaveNews("general", true, {
    runAiSummaries: async () => { throw new Error("AI should not run when no story was saved."); },
    postToSocial: async () => null,
  });

  assert.equal(savedCount, 0);
});

const enrichmentFixture = () => ({
  rewrittenTitle: "A distinct verified market development",
  aiSummary: Array.from({ length: 92 }, (_, index) => `summaryword${index}`).join(" "),
  seoTitle: "Verified market development details",
  metaDescription: "A verified market update with source context and the details readers need to understand the reported development.",
  whyThisMatters: "This development matters to readers following the subject and its reported context.",
  whyItMatters: "The supplied source provides context for readers following this development.",
  keyPoints: ["Point one", "Point two", "Point three", "Point four"],
  keyFacts: ["Fact one", "Fact two", "Fact three"],
  sentiment: "neutral",
  keywords: ["market development", "company report", "business news", "financial update", "market coverage"],
});

const pendingArticle = () => ({
  _id: "imported-story",
  title: "Original source report",
  description: "A source description for a mocked importer regression.",
  content: "Original source content.",
  category: "business",
  publishedAt: new Date("2026-11-04T11:00:00.000Z"),
  toObject() {
    return { ...this };
  },
});

test("AI worker claims only current-import IDs and publishes quality-checked enrichment", async (t) => {
  quietLogs(t);
  const updates = [];
  const claimFilters = [];
  let generatedImage = false;
  t.mock.method(News, "find", (filter) => {
    assert.deepEqual(filter._id.$in, ["imported-story"]);
    assert.equal(filter.aiStatus, "pending");
    return makeQuery([pendingArticle()]);
  });
  t.mock.method(News, "findOneAndUpdate", async (filter) => {
    claimFilters.push(filter);
    return { _id: "imported-story" };
  });
  t.mock.method(News, "findByIdAndUpdate", async (_id, update) => {
    updates.push(update);
    return { modifiedCount: 1 };
  });
  t.mock.method(DailyNewsProcessing, "updateOne", async () => ({ modifiedCount: 1 }));

  const result = await generatePendingAISummaries(["imported-story"], "2026-11-04", {
    enrich: async () => enrichmentFixture(),
    generateImage: async () => {
      generatedImage = true;
      return { generatedImageUrl: "/api/news/image/mock-image" };
    },
  });

  assert.deepEqual(result, { completed: 1, failed: 0 });
  assert.equal(generatedImage, true);
  assert.equal(claimFilters.length, 1);
  assert.equal(claimFilters[0]._id, "imported-story");
  assert.equal(updates[0].aiStatus, "completed");
  assert.equal(updates[0].publishStatus, "published");
  assert.equal(updates[0].title, "A distinct verified market development");
});

test("AI provider failure preserves the legacy source-article fallback publishing behavior", async (t) => {
  quietLogs(t);
  const updates = [];
  const dailyUpdates = [];
  t.mock.method(News, "find", () => makeQuery([pendingArticle()]));
  t.mock.method(News, "findOneAndUpdate", async () => ({ _id: "imported-story" }));
  t.mock.method(News, "findByIdAndUpdate", async (_id, update) => {
    updates.push(update);
    return { modifiedCount: 1 };
  });
  t.mock.method(DailyNewsProcessing, "updateOne", async (_filter, update) => {
    dailyUpdates.push(update);
    return { modifiedCount: 1 };
  });

  const result = await generatePendingAISummaries(["imported-story"], "2026-11-04", {
    enrich: async () => { throw new Error("mocked provider failure"); },
  });

  assert.deepEqual(result, { completed: 1, failed: 0 });
  assert.equal(updates[0].aiStatus, "completed");
  assert.equal(updates[0].publishStatus, "published");
  assert.match(updates[0].aiError, /mocked provider failure/);
  assert.ok(dailyUpdates.some((update) => update.$inc?.aiFailedCount === 1));
});
