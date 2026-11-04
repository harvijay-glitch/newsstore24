import crypto from "crypto";
import axios from "axios";
import NewsOpportunity from "../models/NewsOpportunity.js";
import NewsTrend from "../models/NewsTrend.js";
import { getMergedSeoKeywords } from "./seoKeywordRepository.js";
import { matchNewsKeywords } from "./liveNewsFeeds.js";
import { normalizeKeyword } from "../data/seoKeywords.js";

export const GOOGLE_TRENDS_RSS_URL = "https://trends.google.com/trending/rss?geo=US";
const REQUEST_TIMEOUT_MS = 12000;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_TREND_AGE_MS = 24 * 60 * 60 * 1000;
const STOP_WORDS = new Set(["about", "after", "amid", "from", "have", "into", "over", "that", "their", "there", "this", "what", "when", "where", "which", "with", "would", "your"]);

const decodeXml = (value = "") => String(value)
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
  .replace(/&amp;/gi, "&")
  .replace(/&quot;/gi, "\"")
  .replace(/&apos;/gi, "'")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/\s+/g, " ")
  .trim();

const getTag = (xml, tagName) => {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`, "i"));
  return match ? decodeXml(match[1]) : "";
};

const safeHttpsUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
};

const parseApproximateSearches = (value) => {
  const match = String(value).match(/([\d,.]+)\s*([KMB])?/i);
  if (!match) return 0;
  const count = Number(match[1].replace(/,/g, ""));
  const multiplier = { K: 1_000, M: 1_000_000, B: 1_000_000_000 }[String(match[2] || "").toUpperCase()] || 1;
  return Number.isFinite(count) ? Math.round(count * multiplier) : 0;
};

const meaningfulWords = (value) => normalizeKeyword(value)
  .split(/\s+/)
  .filter((word) => word.length > 2 && !STOP_WORDS.has(word));

export const getTrendPublisherKey = (sourceUrl) => {
  try {
    const host = new URL(sourceUrl).hostname.toLowerCase();
    if (host.endsWith("bbc.co.uk") || host.endsWith("bbc.com") || host.endsWith("bbci.co.uk")) return "bbc";
    if (host.endsWith("cnbc.com")) return "cnbc";
    return host;
  } catch {
    return "";
  }
};

const titleSimilarity = (first, second) => {
  const left = new Set(meaningfulWords(first));
  const right = new Set(meaningfulWords(second));
  if (!left.size || !right.size) return 0;
  const overlap = [...left].filter((word) => right.has(word)).length;
  return overlap / new Set([...left, ...right]).size;
};

export const parseGoogleTrendsFeed = (xml, now = new Date()) => {
  if (typeof xml !== "string" || !/<rss\b/i.test(xml)) throw new Error("Google Trends did not return an RSS feed.");
  const trends = [];
  for (const match of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)) {
    const item = match[1];
    const topic = getTag(item, "title");
    const publishedAtValue = getTag(item, "pubDate");
    const publishedAt = new Date(publishedAtValue);
    if (!topic || !publishedAtValue || Number.isNaN(publishedAt.getTime())) continue;
    if (publishedAt.getTime() > now.getTime() + 5 * 60 * 1000
      || now.getTime() - publishedAt.getTime() > MAX_TREND_AGE_MS) continue;

    const relatedSources = [];
    for (const newsItem of item.matchAll(/<ht:news_item(?:\s[^>]*)?>([\s\S]*?)<\/ht:news_item\s*>/gi)) {
      const sourceUrl = safeHttpsUrl(getTag(newsItem[1], "ht:news_item_url"));
      if (sourceUrl && !relatedSources.includes(sourceUrl)) relatedSources.push(sourceUrl);
    }
    const rawKey = normalizeKeyword(topic);
    if (!rawKey) continue;
    trends.push({
      topic: topic.slice(0, 300),
      trendKey: crypto.createHash("sha256").update(rawKey).digest("hex"),
      publishedAt,
      approximateSearches: parseApproximateSearches(getTag(item, "ht:approx_traffic")),
      relatedSources,
      relatedTitles: [...item.matchAll(/<ht:news_item(?:\s[^>]*)?>([\s\S]*?)<\/ht:news_item\s*>/gi)]
        .map((newsItem) => getTag(newsItem[1], "ht:news_item_title"))
        .filter(Boolean),
    });
    if (trends.length >= 100) break;
  }
  return trends;
};

const scoreTrend = ({ trend, keywordMatches, supportingOpportunities, now }) => {
  const ageHours = Math.max(0, (now.getTime() - trend.publishedAt.getTime()) / (60 * 60 * 1000));
  const freshnessScore = Math.round(100 * (1 - ageHours / 24));
  const relevanceScore = Math.max(0, ...keywordMatches.map((item) => item.relevanceScore));
  const coverageScore = Math.min(100, new Set(supportingOpportunities.map((item) => getTrendPublisherKey(item.sourceUrl)).filter(Boolean)).size * 50);
  const interestScore = Math.min(100, Math.round(30 + 15 * Math.log10(Math.max(1, trend.approximateSearches))));
  const topicScore = Math.round(
    relevanceScore * 0.4 + freshnessScore * 0.25 + interestScore * 0.2 + coverageScore * 0.15
  );
  return { freshnessScore, relevanceScore, coverageScore, topicScore };
};

export const refreshTrendingTopics = async ({
  now = new Date(),
  fetchFeed = async () => {
    const response = await axios.get(GOOGLE_TRENDS_RSS_URL, {
      timeout: REQUEST_TIMEOUT_MS,
      maxContentLength: MAX_FEED_BYTES,
      responseType: "text",
    });
    return response.data;
  },
  loadKeywords = getMergedSeoKeywords,
  loadOpportunities = async () => NewsOpportunity.find({
    publishedAt: { $gte: new Date(now.getTime() - MAX_TREND_AGE_MS), $lte: new Date(now.getTime() + 5 * 60 * 1000) },
    status: { $ne: "dismissed" },
    suggestedAction: "consider_new_coverage",
  }).select("_id title publisher sourceUrl feedId primaryKeyword matchedKeywords publishedAt").lean(),
} = {}) => {
  const xml = await fetchFeed();
  const trends = parseGoogleTrendsFeed(xml, now);
  const [keywords, opportunities] = await Promise.all([loadKeywords(), loadOpportunities()]);
  const saved = [];
  for (const trend of trends) {
    const keywordMatches = matchNewsKeywords({
      title: trend.topic,
      description: trend.relatedTitles.join(" "),
    }, keywords);
    if (!keywordMatches.length) continue;

    const relevantOpportunities = opportunities.filter((opportunity) => {
      const sameKeyword = keywordMatches.some((match) =>
        normalizeKeyword(match.keyword) === normalizeKeyword(opportunity.primaryKeyword)
        || opportunity.matchedKeywords?.some((item) => normalizeKeyword(item.keyword) === normalizeKeyword(match.keyword))
      );
      if (!sameKeyword) return false;
      return trend.relatedTitles.some((title) => titleSimilarity(title, opportunity.title) >= 0.2)
        || titleSimilarity(trend.topic, opportunity.title) >= 0.2;
    });
    const scores = scoreTrend({ trend, keywordMatches, supportingOpportunities: relevantOpportunities, now });
    const supportingOpportunityIds = relevantOpportunities.map((item) => item._id);
    const relatedSourceUrls = [...new Set([
      ...trend.relatedSources,
      ...relevantOpportunities.map((item) => item.sourceUrl).filter(Boolean),
    ])];
    const record = await NewsTrend.findOneAndUpdate(
      { trendKey: trend.trendKey },
      {
        $set: {
          topic: trend.topic,
          source: "Google Trends US Daily Search Trends",
          trendSourceUrl: GOOGLE_TRENDS_RSS_URL,
          relatedSourceUrls,
          supportingOpportunityIds,
          targetKeywords: keywordMatches.map((item) => item.keyword),
          approximateSearches: trend.approximateSearches,
          ...scores,
          discoveredAt: now,
          publishedAt: trend.publishedAt,
        },
        $setOnInsert: { generationStatus: "candidate" },
      },
      { upsert: true, new: true, runValidators: true }
    );
    saved.push(record);
  }
  return { discoveredCount: trends.length, relevantCount: saved.length, trends: saved };
};
