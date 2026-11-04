import test from "node:test";
import assert from "node:assert/strict";
import NewsTrend from "../models/NewsTrend.js";
import { initialSeoKeywords } from "../data/seoKeywords.js";
import { getTrendPublisherKey, parseGoogleTrendsFeed, refreshTrendingTopics } from "../services/trendingTopicsService.js";

const now = new Date("2026-03-20T12:00:00.000Z");
const makeFeed = (items) => `<rss><channel>${items.join("")}</channel></rss>`;
const trendItem = ({ title, date, traffic = "20K+", newsTitle = "Federal Reserve announces new interest rate decision" }) => `
  <item>
    <title>${title}</title>
    <ht:approx_traffic>${traffic}</ht:approx_traffic>
    <pubDate>${date}</pubDate>
    <ht:news_item>
      <ht:news_item_title>${newsTitle}</ht:news_item_title>
      <ht:news_item_url>https://www.bbc.com/news/articles/example</ht:news_item_url>
    </ht:news_item>
    <ht:news_item>
      <ht:news_item_title>Federal Reserve statement moves markets</ht:news_item_title>
      <ht:news_item_url>http://insecure.example/article</ht:news_item_url>
    </ht:news_item>
  </item>`;

test("Google Trends parser retains fresh sources and excludes stale, future, and non-HTTPS items", () => {
  const xml = makeFeed([
    trendItem({ title: "Federal Reserve rate decision", date: "Fri, 20 Mar 2026 11:30:00 GMT" }),
    trendItem({ title: "Stale federal reserve report", date: "Wed, 18 Mar 2026 11:30:00 GMT" }),
    trendItem({ title: "Future federal reserve report", date: "Sat, 21 Mar 2026 11:30:00 GMT" }),
  ]);
  const [trend] = parseGoogleTrendsFeed(xml, now);
  assert.equal(trend.topic, "Federal Reserve rate decision");
  assert.equal(trend.approximateSearches, 20000);
  assert.equal(trend.relatedSources.length, 1);
  assert.equal(trend.relatedSources[0], "https://www.bbc.com/news/articles/example");
});

test("trend discovery ranks target-keyword topics with fresh multi-publisher coverage and persists provenance", async (t) => {
  let savedFilter;
  let savedUpdate;
  t.mock.method(NewsTrend, "findOneAndUpdate", async (filter, update) => {
    savedFilter = filter;
    savedUpdate = update;
    return { _id: "trend-record", trendKey: filter.trendKey, ...update.$set };
  });
  const opportunities = [
    {
      _id: "opportunity-bbc",
      title: "Federal Reserve interest rate decision announced",
      publisher: "BBC News",
      sourceUrl: "https://www.bbc.co.uk/news/business/example",
      feedId: "bbc-business",
      primaryKeyword: "federal reserve news",
      matchedKeywords: [{ keyword: "federal reserve news" }],
      publishedAt: new Date("2026-03-20T11:40:00.000Z"),
    },
    {
      _id: "opportunity-cnbc",
      title: "Federal Reserve interest rate decision affects markets",
      publisher: "CNBC",
      sourceUrl: "https://www.cnbc.com/2026/03/20/fed-example.html",
      feedId: "cnbc-us",
      primaryKeyword: "federal reserve news",
      matchedKeywords: [{ keyword: "federal reserve news" }],
      publishedAt: new Date("2026-03-20T11:45:00.000Z"),
    },
  ];
  const result = await refreshTrendingTopics({
    now,
    fetchFeed: async () => makeFeed([
      trendItem({ title: "Federal Reserve rate decision", date: "Fri, 20 Mar 2026 11:30:00 GMT" }),
    ]),
    loadKeywords: async () => initialSeoKeywords,
    loadOpportunities: async () => opportunities,
  });

  assert.equal(result.discoveredCount, 1);
  assert.equal(result.relevantCount, 1);
  assert.deepEqual(savedFilter, { trendKey: result.trends[0].trendKey });
  assert.equal(savedUpdate.$set.source, "Google Trends US Daily Search Trends");
  assert.equal(savedUpdate.$set.approximateSearches, 20000);
  assert.equal(savedUpdate.$set.coverageScore, 100);
  assert.ok(savedUpdate.$set.topicScore >= 65);
  assert.deepEqual(savedUpdate.$set.targetKeywords, ["federal reserve news"]);
  assert.equal(savedUpdate.$set.supportingOpportunityIds.length, 2);
  assert.ok(savedUpdate.$set.relatedSourceUrls.includes(opportunities[0].sourceUrl));
  assert.ok(savedUpdate.$set.relatedSourceUrls.includes(opportunities[1].sourceUrl));
});

test("trend refresh fails closed when the trend feed fails", async () => {
  await assert.rejects(
    refreshTrendingTopics({ now, fetchFeed: async () => { throw new Error("mock feed failure"); } }),
    /mock feed failure/
  );
});

test("publisher corroboration treats BBC host aliases as one independent source", () => {
  assert.equal(getTrendPublisherKey("https://www.bbc.com/news/example"), "bbc");
  assert.equal(getTrendPublisherKey("https://feeds.bbci.co.uk/news/example"), "bbc");
  assert.equal(getTrendPublisherKey("https://www.cnbc.com/news/example"), "cnbc");
});
