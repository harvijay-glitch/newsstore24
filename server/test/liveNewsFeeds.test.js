import test from "node:test";
import assert from "node:assert/strict";
import { initialSeoKeywords } from "../data/seoKeywords.js";
import {
  groupDuplicateOpportunities,
  isAllowedOpportunitySource,
  LIVE_NEWS_FEEDS,
  matchNewsKeywords,
  parseRssFeed,
  rankNewsOpportunity,
} from "../services/liveNewsFeeds.js";

test("RSS parser preserves publisher URLs and actual publication timestamps", () => {
  const feed = LIVE_NEWS_FEEDS.find((item) => item.id === "bbc-world");
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title><![CDATA[US and Iran hold talks on regional security]]></title>
    <link>https://www.bbc.co.uk/news/articles/example?ref=rss&amp;utm_source=feed</link>
    <pubDate>Tue, 03 Nov 2026 10:30:00 GMT</pubDate>
    <description><![CDATA[Officials discuss Iran and US relations.]]></description>
  </item><item><title>Invalid link</title><link>http://example.test/story</link><pubDate>Tue, 03 Nov 2026 10:30:00 GMT</pubDate></item></channel></rss>`;
  const parsed = parseRssFeed(xml, feed);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, "US and Iran hold talks on regional security");
  assert.equal(parsed[0].sourceUrl, "https://www.bbc.co.uk/news/articles/example?ref=rss&utm_source=feed");
  assert.equal(parsed[0].publishedAt.toISOString(), "2026-11-03T10:30:00.000Z");
  assert.throws(() => parseRssFeed("<html>Unavailable</html>", feed), /RSS feed/);
});

test("RSS story matching uses the supplied keyword catalog only", () => {
  const matches = matchNewsKeywords({
    title: "US and Iran discuss war risks as China watches talks",
    description: "A dated report on US Iran relations and regional diplomacy.",
  }, initialSeoKeywords);
  const terms = matches.map((item) => item.keyword);
  assert.ok(terms.includes("iran us war news"));
  assert.ok(terms.includes("us iran news"));
  assert.ok(terms.includes("us china news"));
  assert.ok(matches.every((item) => Number.isFinite(item.relevanceScore)));
  assert.ok(!terms.includes("startup funding news"));
  const falseMatches = matchNewsKeywords({
    title: "Ukraine aid centre attacked as Russia advances",
    description: "Regional conflict continues near the border.",
  }, initialSeoKeywords);
  assert.equal(falseMatches.some((item) => item.keyword === "iran us war news"), false);
  assert.equal(falseMatches.some((item) => item.keyword === "us iran news"), false);
});

test("headline matches rank above incidental keyword mentions in descriptions", () => {
  const headlineMatch = matchNewsKeywords({
    title: "Artificial intelligence policy debate continues",
    description: "Lawmakers discuss technology policy.",
  }, initialSeoKeywords).find((item) => item.keyword === "artificial intelligence news");
  const contextOnlyMatch = matchNewsKeywords({
    title: "Midterm elections could jolt stocks",
    description: "Wall Street weighs artificial intelligence among other sectors.",
  }, initialSeoKeywords).find((item) => item.keyword === "artificial intelligence news");

  assert.ok(headlineMatch);
  assert.ok(contextOnlyMatch);
  assert.ok(headlineMatch.relevanceScore > contextOnlyMatch.relevanceScore);
  assert.equal(contextOnlyMatch.relevanceScore, 25);
});

test("ranking combines relevance, freshness, source, priority and existing coverage", () => {
  const now = new Date("2026-11-04T10:00:00.000Z");
  const matchedKeywords = [{
    keyword: "federal reserve news",
    priority: "Build authority",
    category: "Business",
    angle: "Fed decisions and rate explainers.",
    relevanceScore: 100,
  }];
  const story = {
    title: "Federal Reserve issues FOMC statement",
    description: "Federal Reserve statement on monetary policy.",
    publishedAt: new Date("2026-11-04T08:00:00.000Z"),
  };
  const unserved = rankNewsOpportunity({
    story,
    matchedKeywords,
    sourceReliability: 1,
    articles: [],
    fetchedAt: now,
  });
  const covered = rankNewsOpportunity({
    story,
    matchedKeywords,
    sourceReliability: 1,
    articles: [{
      _id: "existing",
      title: "Federal Reserve announces new policy",
      description: "Federal Reserve monetary policy announcement.",
      primaryKeyword: "federal reserve news",
      publishedAt: new Date("2026-11-01T00:00:00.000Z"),
    }],
    fetchedAt: now,
  });
  assert.equal(unserved.opportunityScore > covered.opportunityScore, true);
  assert.equal(unserved.suggestedAction, "consider_new_coverage");
  assert.equal(covered.suggestedAction, "review_existing_article");
  assert.match(unserved.editorialReason, /not a Google ranking prediction/);
  assert.ok(["High opportunity", "Medium opportunity", "Low opportunity"].includes(unserved.opportunityLevel));
});

test("duplicate events group multiple publishers and disallowed source links are rejected", () => {
  const records = [
    { _id: "story-a", title: "Federal Reserve cuts interest rates after meeting", primaryKeyword: "federal reserve news", publisher: "CNBC", sourceUrl: "https://www.cnbc.com/story-a", publishedAt: new Date("2026-11-04T08:00:00Z"), opportunityScore: 80, opportunityLevel: "High opportunity", status: "new" },
    { _id: "story-b", title: "Federal Reserve cuts interest rates after meeting today", primaryKeyword: "federal reserve news", publisher: "BBC News", sourceUrl: "https://www.bbc.co.uk/story-b", publishedAt: new Date("2026-11-04T09:00:00Z"), opportunityScore: 65, opportunityLevel: "Medium opportunity", status: "new" },
  ];
  const grouped = groupDuplicateOpportunities(records);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].duplicateCount, 1);
  assert.equal(grouped[0].sources.length, 2);
  assert.equal(isAllowedOpportunitySource("https://www.cnbc.com/story"), true);
  assert.equal(isAllowedOpportunitySource("https://evilcnbc.com/story"), false);
  assert.equal(isAllowedOpportunitySource("http://www.cnbc.com/story"), false);
});
