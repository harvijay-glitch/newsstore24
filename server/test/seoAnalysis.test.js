import test from "node:test";
import assert from "node:assert/strict";
import { initialSeoKeywords, normalizeKeyword } from "../data/seoKeywords.js";
import { buildSeoOverview } from "../services/seoAnalysis.js";

test("initial keyword catalog preserves the supplied research values", () => {
  assert.equal(initialSeoKeywords.length, 22);
  const expected = new Map([
    ["iran us war news", [90500, 23, 1.37, "Test first"]],
    ["us iran news", [301000, 24, 2.26, "Test first"]],
    ["government shutdown news", [110000, 24, null, "Test first"]],
    ["news about ripple", [368000, 25, 3.15, "Test first"]],
    ["small business news", [720, 29, 5.44, "Test first"]],
    ["technology trends 2026", [320, 33, 5.88, "Test first"]],
    ["ai regulation news", [1900, 42, 6.46, "Test first"]],
    ["us china news", [6600, 44, 2.71, "Test first"]],
    ["consumer finance news", [40, 48, null, "Test first"]],
    ["inflation news", [5400, 50, 5.79, "Test first"]],
    ["personal finance news", [1000, 59, 6.62, "Build authority"]],
    ["tech layoffs news", [140, 61, null, "Build authority"]],
    ["startup funding news", [720, 64, 5.29, "Build authority"]],
    ["federal reserve news", [4400, 66, 3.89, "Build authority"]],
    ["semiconductor news", [2900, 67, 5.06, "Build authority"]],
    ["streaming service news", [110, 72, null, "Build authority"]],
    ["artificial intelligence news", [90500, 82, 5.60, "Long-term"]],
    ["business news", [33100, 93, 4.70, "Long-term"]],
    ["technology news", [40500, 98, 3.25, "Long-term"]],
    ["finance news", [60500, 100, 5.20, "Long-term"]],
    ["entertainment news", [135000, 100, 0.31, "Long-term"]],
    ["celebrity news", [201000, 100, 0.16, "Long-term"]],
  ]);
  for (const item of initialSeoKeywords) {
    assert.deepEqual(
      [item.volume, item.difficulty, item.cpc, item.priority],
      expected.get(item.keyword),
      item.keyword,
    );
    assert.ok(item.angle);
    assert.ok(item.category);
  }
  assert.equal(normalizeKeyword("  US   Iran News "), "us iran news");
});

test("overview derives coverage and recommendations without claiming live trends", () => {
  const generatedAt = new Date("2026-11-03T12:00:00.000Z");
  const keywords = [
    { keyword: "iran us war news", volume: 90500, difficulty: 23, cpc: 1.37, priority: "Test first", category: "World", angle: "Dated explainer" },
    { keyword: "us iran news", volume: 301000, difficulty: 24, cpc: 2.26, priority: "Test first", category: "World", angle: "Topic hub" },
  ];
  const articles = [
    {
      _id: "article-1",
      title: "Iran US War News: latest developments",
      url: "https://newsstore24.com/article/iran",
      slug: "iran",
      category: "World",
      primaryKeyword: "iran us war news",
      secondaryKeywords: ["middle east"],
      keywords: [],
      seoTitle: "",
      metaDescription: "",
      content: "<a href=\"/article/background\">Background</a>",
      image: "cover.jpg",
      publishedAt: new Date("2026-07-01T00:00:00.000Z"),
      updatedAt: new Date("2026-07-01T00:00:00.000Z"),
    },
    {
      _id: "article-2",
      title: "Iran US War News: latest developments",
      url: "https://newsstore24.com/article/iran-copy",
      slug: "iran-copy",
      category: "World",
      primaryKeyword: "iran us war news",
      secondaryKeywords: [],
      keywords: [],
      seoTitle: "Iran US update",
      metaDescription: "A dated summary.",
      content: "",
      image: "",
      publishedAt: new Date("2026-06-01T00:00:00.000Z"),
    },
  ];

  const overview = buildSeoOverview({ keywords, articles, generatedAt });
  assert.equal(overview.liveNewsDiscoveryAvailable, false);
  assert.equal(overview.summary.targetedCount, 1);
  assert.equal(overview.summary.uncoveredCount, 1);
  assert.equal(overview.summary.cannibalizationCount, 1);
  assert.equal(overview.keywords[0].contentStatus, "Targeted");
  assert.equal(overview.keywords[0].primaryArticles.length, 2);
  assert.equal(overview.keywords[1].contentStatus, "Uncovered");
  assert.equal(overview.recommendations.length, 1);
  assert.equal(overview.recommendations[0].primaryKeyword, "us iran news");
  assert.equal(overview.recommendations[0].liveNewsDiscoveryAvailable, false);
  assert.match(overview.recommendations[0].reason, /not live Google metrics/i);
  assert.deepEqual(overview.recommendations[0].internalLinks.map((item) => item.title), [articles[0].title, articles[1].title]);
  assert.ok(overview.seoSuggestions[0].suggestions.some((item) => item.includes("meta description")));
  assert.ok(overview.seoSuggestions[0].suggestions.some((item) => item.includes("factual update")));
  assert.ok(overview.seoSuggestions[0].structuredDataStatus.includes("existing article SEO component"));
  assert.ok(overview.seoSuggestions[0].imageAltStatus.includes("derives image alt"));
});
