import crypto from "crypto";
import axios from "axios";
import News from "../models/News.js";
import NewsOpportunity from "../models/NewsOpportunity.js";
import { isLikelyDuplicateStory } from "./editorialService.js";
import { getMergedSeoKeywords } from "./seoKeywordRepository.js";
import { normalizeKeyword } from "../data/seoKeywords.js";

export const LIVE_NEWS_FEEDS = Object.freeze([
  { id: "bbc-world", publisher: "BBC News", category: "World", reliability: 0.92, rssUrl: "https://feeds.bbci.co.uk/news/world/rss.xml", allowedHost: "bbc.co.uk", ttlMinutes: 15 },
  { id: "bbc-business", publisher: "BBC News", category: "Business", reliability: 0.92, rssUrl: "https://feeds.bbci.co.uk/news/business/rss.xml", allowedHost: "bbc.co.uk", ttlMinutes: 15 },
  { id: "bbc-technology", publisher: "BBC News", category: "Technology", reliability: 0.92, rssUrl: "https://feeds.bbci.co.uk/news/technology/rss.xml", allowedHost: "bbc.co.uk", ttlMinutes: 15 },
  { id: "cnbc-us", publisher: "CNBC", category: "Business", reliability: 0.86, rssUrl: "https://www.cnbc.com/id/100003114/device/rss/rss.html", allowedHost: "cnbc.com", ttlMinutes: 60 },
  { id: "cnbc-international", publisher: "CNBC International", category: "World", reliability: 0.86, rssUrl: "https://www.cnbc.com/id/100727362/device/rss/rss.html", allowedHost: "cnbc.com", ttlMinutes: 60 },
  { id: "federal-reserve", publisher: "Federal Reserve Board", category: "Finance", reliability: 1, rssUrl: "https://www.federalreserve.gov/feeds/press_all.xml", allowedHost: "federalreserve.gov", ttlMinutes: 15 },
]);

const FEED_TIMEOUT_MS = 10000;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_FEED_ITEMS = 100;
const CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const feedCache = new Map();
const pendingFeedRequests = new Map();
const feedHealth = new Map();
const entityMap = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: "\"",
  nbsp: " ",
};
const ignoredWords = new Set(["news", "about", "latest", "updates", "the", "and", "for", "with"]);
const keywordConcepts = {
  "iran us war news": [["iran", "iranian"], ["us", "american", "united states"], ["war", "conflict", "military", "attack", "strike", "tensions"]],
  "us iran news": [["us", "american", "united states"], ["iran", "iranian"]],
  "government shutdown news": [["government", "federal"], ["shutdown", "shut down", "funding lapse"]],
  "news about ripple": [["ripple", "xrp"]],
  "small business news": [["small"], ["business", "businesses"]],
  "technology trends 2026": [["technology", "tech"], ["trend", "trends"], ["2026"]],
  "ai regulation news": [["artificial intelligence", "ai"], ["regulation", "regulatory", "policy", "bill", "law"]],
  "us china news": [["us", "american", "united states"], ["china", "chinese"]],
  "consumer finance news": [["consumer"], ["finance", "financial"]],
  "inflation news": [["inflation", "cpi", "consumer prices"]],
  "personal finance news": [["personal"], ["finance", "financial"]],
  "tech layoffs news": [["technology", "tech"], ["layoff", "layoffs", "job cuts"]],
  "startup funding news": [["startup", "startups"], ["funding", "fundraise", "investment"]],
  "federal reserve news": [["federal reserve", "fed", "fomc"]],
  "semiconductor news": [["semiconductor", "semiconductors", "chip", "chips"]],
  "streaming service news": [["streaming"], ["service", "services", "platform"]],
  "artificial intelligence news": [["artificial intelligence", "ai"]],
  "business news": [["business", "businesses"]],
  "technology news": [["technology", "tech"]],
  "finance news": [["finance", "financial"]],
  "entertainment news": [["entertainment", "film", "movie", "television", "music"]],
  "celebrity news": [["celebrity", "celebrities", "actor", "actress"]],
};

const decodeXml = (value = "") => String(value)
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (match, number) => String.fromCodePoint(Number(number)))
  .replace(/&([a-z]+);/gi, (match, name) => entityMap[name.toLowerCase()] ?? match)
  .replace(/\s+/g, " ")
  .trim();

const getTag = (xml, tagName) => {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`, "i"));
  return match ? decodeXml(match[1]) : "";
};

const safeSourceUrl = (value, feed) => {
  try {
    const url = new URL(value, feed.rssUrl);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || (host !== feed.allowedHost && !host.endsWith(`.${feed.allowedHost}`))) return "";
    return url.toString();
  } catch {
    return "";
  }
};

export const parseRssFeed = (xml, feed) => {
  if (typeof xml !== "string" || !/<rss\b/i.test(xml)) {
    throw new Error("The source did not return an RSS feed.");
  }
  const items = [];
  for (const block of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)) {
    const item = block[1];
    const title = getTag(item, "title");
    const sourceUrl = safeSourceUrl(getTag(item, "link"), feed);
    const publishedAtValue = getTag(item, "pubDate") || getTag(item, "published") || getTag(item, "updated");
    const publishedAt = new Date(publishedAtValue);
    if (!title || !sourceUrl || !publishedAtValue || Number.isNaN(publishedAt.getTime())) continue;
    items.push({
      title: title.slice(0, 500),
      sourceUrl,
      publishedAt,
      description: getTag(item, "description").slice(0, 2000),
    });
    if (items.length >= MAX_FEED_ITEMS) break;
  }
  return items;
};

const hasTerm = (text, term) => {
  const normalizedTerm = normalizeKeyword(term);
  if (normalizedTerm.includes(" ")) return text.includes(normalizedTerm);
  return new RegExp(`\\b${normalizedTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text);
};

export const matchNewsKeywords = (story, keywords) => {
  const titleText = normalizeKeyword(story.title);
  const searchableText = normalizeKeyword(`${story.title} ${story.description || ""}`);
  const matched = [];
  for (const keyword of keywords) {
    const concepts = keywordConcepts[normalizeKeyword(keyword.keyword)]
      || [normalizeKeyword(keyword.keyword).split(/[^a-z0-9]+/).filter((token) => token.length > 1 && !ignoredWords.has(token)).map((token) => [token])];
    if (!concepts.length) continue;
    const overlap = concepts.filter((alternatives) => alternatives.some((term) => hasTerm(searchableText, term))).length;
    const matchRatio = overlap / concepts.length;
    if (overlap === concepts.length) {
      const titleOverlap = concepts.filter((alternatives) => alternatives.some((term) => hasTerm(titleText, term))).length;
      matched.push({
        keyword: keyword.keyword,
        priority: keyword.priority,
        category: keyword.category,
        angle: keyword.angle || "",
        volume: keyword.volume,
        difficulty: keyword.difficulty,
        cpc: keyword.cpc,
        relevanceScore: Math.round(matchRatio * (titleOverlap === 0 ? 25 : 70 + 30 * titleOverlap / concepts.length)),
      });
    }
  }
  return matched.sort((first, second) =>
    second.relevanceScore - first.relevanceScore
    || ["Test first", "Build authority", "Long-term"].indexOf(first.priority)
      - ["Test first", "Build authority", "Long-term"].indexOf(second.priority)
  );
};

const matchExistingArticles = (story, matchedKeywords, articles) => articles.filter((article) => {
  const keywordSet = new Set(matchedKeywords.map((item) => normalizeKeyword(item.keyword)));
  const existingKeywords = [
    article.primaryKeyword,
    ...(article.secondaryKeywords || []),
    ...(article.keywords || []),
  ].map(normalizeKeyword);
  if (existingKeywords.some((keyword) => keywordSet.has(keyword))) return true;
  return isLikelyDuplicateStory(
    { title: story.title, description: story.description },
    { title: article.title, originalTitle: article.originalTitle, description: article.description, originalDescription: article.originalDescription }
  );
});

export const rankNewsOpportunity = ({ story, matchedKeywords, sourceReliability, articles, fetchedAt }) => {
  const bestMatch = matchedKeywords[0];
  if (!bestMatch) return null;
  const publishedAt = new Date(story.publishedAt);
  const ageHours = Math.max(0, (fetchedAt.getTime() - publishedAt.getTime()) / 3600000);
  const freshnessScore = ageHours <= 6 ? 25 : ageHours <= 24 ? 20 : ageHours <= 72 ? 12 : ageHours <= 168 ? 5 : 0;
  const relevanceScore = Math.max(...matchedKeywords.map((match) => match.relevanceScore));
  const matchingArticles = matchExistingArticles(story, matchedKeywords, articles);
  const recentRelatedArticles = matchingArticles.filter((article) => {
    const lastUpdate = new Date(article.updatedAt || article.publishedAt || 0);
    return fetchedAt.getTime() - lastUpdate.getTime() <= 30 * 24 * 60 * 60 * 1000;
  });
  const coveragePenalty = recentRelatedArticles.length ? 20 : matchingArticles.length ? 8 : 0;
  const priorityBonus = bestMatch.priority === "Test first" ? 10 : bestMatch.priority === "Build authority" ? 7 : 4;
  const relevancePoints = Math.round(relevanceScore * 0.4);
  const sourcePoints = Math.round(sourceReliability * 15);
  const usefulnessPoints = bestMatch.angle ? 10 : 4;
  const opportunityScore = Math.max(0, Math.min(100,
    relevancePoints + freshnessScore + sourcePoints + usefulnessPoints + priorityBonus - coveragePenalty
  ));
  const opportunityLevel = opportunityScore >= 70
    ? "High opportunity"
    : opportunityScore >= 45
      ? "Medium opportunity"
      : "Low opportunity";
  const category = recentRelatedArticles[0]?.category || bestMatch.category || story.feedCategory;
  const suggestedAction = matchingArticles.length ? "review_existing_article" : "consider_new_coverage";
  const editorialReason = matchingArticles.length
    ? `${matchedKeywords.map((item) => item.keyword).join(", ")} matches this source story, and ${matchingArticles.length} published article(s) may already cover the topic. Review their dates and facts before planning an update.`
    : `${matchedKeywords.map((item) => item.keyword).join(", ")} matches this source story, and no similar published article was found in the checked set. This is an internal editorial suggestion, not a Google ranking prediction.`;

  return {
    matchedKeywords,
    primaryKeyword: bestMatch.keyword,
    secondaryKeywords: matchedKeywords.slice(1).map((item) => item.keyword),
    relevanceScore,
    opportunityScore,
    opportunityLevel,
    editorialReason,
    matchingArticles: matchingArticles.slice(0, 5).map((article) => ({
      id: String(article._id),
      title: article.title,
      url: article.url,
      updatedAt: article.updatedAt || article.publishedAt || null,
    })),
    suggestedAction,
    category,
  };
};

export const groupDuplicateOpportunities = (opportunities) => {
  const sorted = [...opportunities].sort((a, b) =>
    b.opportunityScore - a.opportunityScore || new Date(b.publishedAt) - new Date(a.publishedAt)
  );
  const groups = [];
  const claimed = new Set();
  for (const representative of sorted) {
    if (claimed.has(String(representative._id))) continue;
    const members = [representative];
    claimed.add(String(representative._id));
    for (const candidate of sorted) {
      if (claimed.has(String(candidate._id))) continue;
      const sameKeyword = normalizeKeyword(candidate.primaryKeyword) === normalizeKeyword(representative.primaryKeyword);
      const withinWindow = Math.abs(new Date(candidate.publishedAt) - new Date(representative.publishedAt)) <= 72 * 60 * 60 * 1000;
      if (sameKeyword && withinWindow && isLikelyDuplicateStory(
        { title: candidate.title },
        { title: representative.title }
      )) {
        members.push(candidate);
        claimed.add(String(candidate._id));
      }
    }
    const selected = members.find((item) => item.status !== "dismissed") || representative;
    const selectedData = typeof selected.toObject === "function" ? selected.toObject() : selected;
    groups.push({
      ...selectedData,
      ids: members.map((item) => String(item._id)),
      sources: members.map((item) => ({
        publisher: item.publisher,
        sourceUrl: item.sourceUrl,
        publishedAt: item.publishedAt,
      })),
      duplicateCount: members.length - 1,
      publishedAt: new Date(Math.max(...members.map((item) => new Date(item.publishedAt).getTime()))),
      opportunityScore: Math.max(...members.map((item) => item.opportunityScore)),
      opportunityLevel: members.sort((a, b) => b.opportunityScore - a.opportunityScore)[0].opportunityLevel,
      status: members.every((item) => item.status === "dismissed") ? "dismissed" : selected.status,
    });
  }
  return groups;
};

const fetchFeedDirect = async (feed, now) => {
  const cached = feedCache.get(feed.id);
  if (cached && cached.expiresAt > now.getTime()) {
    return { feed, items: cached.items, fetchedAt: cached.fetchedAt, cached: true, stale: false };
  }
  try {
    const response = await axios.get(feed.rssUrl, {
      timeout: FEED_TIMEOUT_MS,
      maxContentLength: MAX_FEED_BYTES,
      responseType: "text",
      headers: { "User-Agent": "NewsStore24-Editorial-Discovery/1.0 (+https://www.newsstore24.com)" },
    });
    const items = parseRssFeed(response.data, feed);
    const fetchedAt = new Date();
    const ttlMatch = response.data.match(/<ttl>\s*(\d+)\s*<\/ttl>/i);
    const ttlMinutes = ttlMatch
      ? Math.min(240, Math.max(feed.ttlMinutes, Number(ttlMatch[1])))
      : feed.ttlMinutes;
    feedCache.set(feed.id, {
      items,
      fetchedAt,
      expiresAt: fetchedAt.getTime() + ttlMinutes * 60 * 1000,
    });
    feedHealth.set(feed.id, { state: "available", lastFetchedAt: fetchedAt, lastError: "" });
    return { feed, items, fetchedAt, cached: false, stale: false };
  } catch (error) {
    const previous = feedCache.get(feed.id);
    const state = previous ? "stale" : "unavailable";
    feedHealth.set(feed.id, { state, lastFetchedAt: previous?.fetchedAt || null, lastError: error.message });
    return {
      feed,
      items: previous?.items || [],
      fetchedAt: previous?.fetchedAt || null,
      cached: Boolean(previous),
      stale: Boolean(previous),
      error: error.message,
    };
  }
};

const fetchFeed = async (feed, now) => {
  const cached = feedCache.get(feed.id);
  if (cached && cached.expiresAt > now.getTime()) {
    return { feed, items: cached.items, fetchedAt: cached.fetchedAt, cached: true, stale: false };
  }
  const pending = pendingFeedRequests.get(feed.id);
  if (pending) return pending;
  const request = fetchFeedDirect(feed, now);
  pendingFeedRequests.set(feed.id, request);
  try {
    return await request;
  } finally {
    pendingFeedRequests.delete(feed.id);
  }
};

const getStoryKey = (sourceUrl) => {
  const url = new URL(sourceUrl);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|ref|source|campaign)/i.test(key)) url.searchParams.delete(key);
  }
  return crypto.createHash("sha256").update(url.toString()).digest("hex");
};

export const refreshLiveNewsOpportunities = async ({ now = new Date() } = {}) => {
  const results = await Promise.all(LIVE_NEWS_FEEDS.map((feed) => fetchFeed(feed, now)));
  const availableFeeds = results.filter((result) => !result.error).length;
  const feedStatuses = results.map(({ feed, fetchedAt, cached, stale, error }) => ({
    id: feed.id,
    publisher: feed.publisher,
    category: feed.category,
    state: error ? (stale ? "stale" : "unavailable") : "available",
    lastFetchedAt: fetchedAt,
    cached,
    error: error ? "Feed request failed; check the source later." : "",
  }));
  if (!availableFeeds && !results.some((result) => result.items.length)) {
    return { refreshedAt: new Date(), feedStatuses, matchedCount: 0, unavailable: true };
  }

  const [keywords, articles] = await Promise.all([
    getMergedSeoKeywords(),
    News.find({ publishStatus: "published" })
      .select("title url originalTitle description originalDescription category primaryKeyword secondaryKeywords keywords publishedAt updatedAt")
      .sort({ publishedAt: -1 })
      .limit(2000)
      .lean(),
  ]);
  const fetchedAt = new Date();
  const oldestAllowed = fetchedAt.getTime() - CACHE_MAX_AGE_MS;
  const candidates = [];
  for (const result of results) {
    for (const item of result.items) {
      if (item.publishedAt.getTime() < oldestAllowed || item.publishedAt.getTime() > fetchedAt.getTime() + 5 * 60 * 1000) continue;
      const story = { ...item, feedCategory: result.feed.category };
      const matchedKeywords = matchNewsKeywords(story, keywords);
      if (!matchedKeywords.length) continue;
      const ranked = rankNewsOpportunity({
        story,
        matchedKeywords,
        sourceReliability: result.feed.reliability,
        articles,
        fetchedAt,
      });
      if (!ranked) continue;
      candidates.push({
        storyKey: getStoryKey(item.sourceUrl),
        title: item.title,
        sourceSummary: item.description,
        publisher: result.feed.publisher,
        sourceUrl: item.sourceUrl,
        feedId: result.feed.id,
        publishedAt: item.publishedAt,
        fetchedAt: result.fetchedAt || fetchedAt,
        ...ranked,
      });
    }
  }

  for (const candidate of candidates) {
    await NewsOpportunity.updateOne(
      { storyKey: candidate.storyKey },
      {
        $set: {
          ...candidate,
        },
        $setOnInsert: { status: "new" },
      },
      { upsert: true, runValidators: true }
    );
  }
  return {
    refreshedAt: fetchedAt,
    feedStatuses,
    matchedCount: candidates.length,
    unavailable: availableFeeds === 0,
  };
};

export const getLiveNewsFeedStatuses = () => LIVE_NEWS_FEEDS.map((feed) => {
  const health = feedHealth.get(feed.id);
  const cached = feedCache.get(feed.id);
  const stale = Boolean(cached && Date.now() - cached.fetchedAt.getTime() > feed.ttlMinutes * 60 * 1000);
  const state = health?.state === "unavailable" || health?.state === "stale"
    ? health.state
    : cached && stale
      ? "stale"
      : health?.state || (cached ? "available" : "not_checked");
  return {
    id: feed.id,
    publisher: feed.publisher,
    category: feed.category,
    state,
    lastFetchedAt: health?.lastFetchedAt || cached?.fetchedAt || null,
    error: health?.lastError ? "Feed request failed; check the source later." : "",
  };
});

export const isAllowedOpportunitySource = (urlValue) => {
  try {
    const url = new URL(urlValue);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:"
      && LIVE_NEWS_FEEDS.some((feed) => host === feed.allowedHost || host.endsWith(`.${feed.allowedHost}`));
  } catch {
    return false;
  }
};
