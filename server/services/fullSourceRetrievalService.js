import axios from "axios";
import { lookup as dnsLookup } from "node:dns/promises";
import https from "node:https";
import { isIP } from "node:net";
import { LIVE_NEWS_FEEDS } from "./liveNewsFeeds.js";

const MAX_SOURCE_AGE_MS = 48 * 60 * 60 * 1000;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MIN_ARTICLE_TEXT_LENGTH = 500;
const MIN_ARTICLE_PARAGRAPHS = 3;
const ROBOTS_CACHE_MS = 6 * 60 * 60 * 1000;
const DEFAULT_CRAWL_DELAY_MS = 1000;
const MAX_WAIT_MS = 3000;
const DNS_LOOKUP_TIMEOUT_MS = 10000;
const USER_AGENT = "NewsStore24SourceVerifier/1.0";
const approvedHosts = new Set(LIVE_NEWS_FEEDS.flatMap(({ allowedHost }) => [allowedHost, `www.${allowedHost}`]));

const isPublicAddress = (address) => {
  const family = isIP(address);
  if (family === 4) {
    const [first, second, third] = address.split(".").map(Number);
    return !(
      first === 0 || first === 10 || first === 127 || first >= 224
      || (first === 100 && second >= 64 && second <= 127)
      || (first === 169 && second === 254)
      || (first === 172 && second >= 16 && second <= 31)
      || (first === 192 && (second === 0 || second === 168))
      || (first === 192 && second === 88 && third === 99)
      || (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100)))
      || (first === 203 && second === 0 && third === 113)
    );
  }
  if (family !== 6) return false;
  const normalized = address.toLowerCase().split("%")[0];
  const groups = normalized.split(":");
  const firstGroup = Number.parseInt(groups[0], 16);
  const secondGroup = Number.parseInt(groups[1] || "0", 16);
  if (!Number.isFinite(firstGroup) || firstGroup < 0x2000 || firstGroup > 0x3fff) return false;
  return !(
    firstGroup === 0x2001 && (secondGroup <= 0x03ff || secondGroup === 0x0db8)
    || firstGroup === 0x2002
  );
};

const resolveHostWithTimeout = (hostname, resolveHost, timeoutMs) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    const error = new Error("Publisher DNS lookup timed out.");
    error.code = "ETIMEDOUT";
    reject(error);
  }, timeoutMs);
  Promise.resolve()
    .then(() => resolveHost(hostname))
    .then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
});

const resolvePublicHost = async (hostname, resolveHost, cache, timeoutMs) => {
  if (cache.has(hostname)) return cache.get(hostname);
  const result = await resolveHostWithTimeout(hostname, resolveHost, timeoutMs);
  const addresses = Array.isArray(result) ? result : [result];
  if (!addresses.length || addresses.some((entry) => !entry?.address || !isPublicAddress(entry.address))) {
    const error = new Error("Publisher host resolved to a non-public IP address.");
    error.code = "ERR_PRIVATE_ADDRESS";
    throw error;
  }
  cache.set(hostname, addresses);
  return addresses;
};

const stripMarkup = (value) => String(value || "")
  .replace(/<!--[\s\S]*?-->/g, " ")
  .replace(/<(script|style|noscript|svg|nav|header|footer|form|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_match, number) => String.fromCodePoint(Number(number)))
  .replace(/&nbsp;/gi, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&quot;/gi, "\"")
  .replace(/&#39;|&apos;/gi, "'")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/\s+/g, " ")
  .trim();

const isPaywalled = (html) =>
  /(?:property|name)=["'](?:article:content_tier|content_tier)["'][^>]*content=["'](?:metered|paid|subscriber)["']/i.test(html)
  || /["']?isAccessibleForFree["']?\s*:\s*false/i.test(html)
  || /(?:content|value)=["']false["'][^>]*(?:isAccessibleForFree|is-accessible-for-free)/i.test(html)
  || /(?:class|id|data-testid)=["'][^"']*(?:paywall|subscription-wall|subscriber-only|metered-content)[^"']*["']/i.test(html);

const pathMatches = (rule, path) => {
  const endAnchored = rule.endsWith("$");
  const pattern = (endAnchored ? rule.slice(0, -1) : rule)
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}${endAnchored ? "$" : ".*"}`).test(path);
};

const parseRobots = (body) => {
  const groups = [];
  let group = null;
  let hasDirectives = false;
  for (const rawLine of String(body || "").split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0].trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!group || hasDirectives) {
        group = { agents: [], rules: [], crawlDelays: [] };
        groups.push(group);
        hasDirectives = false;
      }
      group.agents.push(value.toLowerCase());
    } else if (group && (key === "allow" || key === "disallow") && value) {
      group.rules.push({ allow: key === "allow", path: value });
      hasDirectives = true;
    } else if (group && key === "crawl-delay" && Number.isFinite(Number(value))) {
      group.crawlDelays.push(Math.max(0, Number(value) * 1000));
      hasDirectives = true;
    }
  }
  const userAgent = USER_AGENT.toLowerCase();
  const specificGroups = groups.filter((item) => item.agents.some((agent) =>
    agent !== "*" && userAgent.includes(agent)
  ));
  const mostSpecificLength = Math.max(0, ...specificGroups.flatMap((item) =>
    item.agents.filter((agent) => agent !== "*" && userAgent.includes(agent)).map((agent) => agent.length)
  ));
  const applicable = specificGroups.length
    ? specificGroups.filter((item) => item.agents.some((agent) => agent.length === mostSpecificLength))
    : groups.filter((item) => item.agents.includes("*"));
  return {
    rules: applicable.flatMap((item) => item.rules),
    crawlDelayMs: Math.max(DEFAULT_CRAWL_DELAY_MS, ...applicable.flatMap((item) => item.crawlDelays), 0),
  };
};

const isAllowedByRobots = (rules, url) => {
  const path = `${url.pathname}${url.search}`;
  const matchingRules = rules.filter((rule) => pathMatches(rule.path, path));
  if (!matchingRules.length) return true;
  matchingRules.sort((left, right) =>
    right.path.replace(/[*$]/g, "").length - left.path.replace(/[*$]/g, "").length
    || Number(right.allow) - Number(left.allow)
  );
  return matchingRules[0].allow;
};

const parseRetryAfter = (value, now) => {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return new Date(now.getTime() + Math.max(0, seconds) * 1000);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const extractArticleText = (html) => {
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i)
    || html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i);
  const region = articleMatch?.[1] || html;
  const paragraphs = [...region.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)]
    .map((match) => stripMarkup(match[1]))
    .filter((paragraph) => paragraph.length >= 40);
  const text = [...new Set(paragraphs)].join("\n\n");
  return { text, paragraphCount: new Set(paragraphs).size };
};

const extractPublishedAt = (html, fallback) => {
  const candidates = [];
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const name = tag.match(/(?:property|name|itemprop)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (!["article:published_time", "datepublished", "parsely-pub-date", "pubdate", "publishdate"].includes(name)) continue;
    const value = tag.match(/\bcontent=["']([^"']+)["']/i)?.[1];
    if (value) candidates.push(value);
  }
  const structuredDate = html.match(/["']datePublished["']\s*:\s*["']([^"']+)["']/i)?.[1];
  if (structuredDate) candidates.push(structuredDate);
  const articleRegion = html.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i)?.[1]
    || html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1]
    || html;
  const timeDate = articleRegion.match(/<time\b[^>]*datetime=["']([^"']+)["']/i)?.[1];
  if (timeDate) candidates.push(timeDate);
  for (const candidate of candidates) {
    const date = new Date(candidate);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return fallback;
};

const defaultRequest = (url, config) => axios.get(url, config);

export const createFullSourceRetriever = ({
  request = defaultRequest,
  resolveHost = (hostname) => dnsLookup(hostname, { all: true, verbatim: true }),
  dnsTimeoutMs = DNS_LOOKUP_TIMEOUT_MS,
  now = () => new Date(),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  maxWaitMs = MAX_WAIT_MS,
} = {}) => {
  const robotsCache = new Map();
  const nextRequestAt = new Map();

  const requestUrl = async (url, headers = {}, resolvedHosts = new Map()) => {
    const hostname = new URL(url).hostname.toLowerCase();
    const addresses = await resolvePublicHost(hostname, resolveHost, resolvedHosts, dnsTimeoutMs);
    const agent = new https.Agent({
      lookup: (requestedHostname, options, callback) => {
        if (requestedHostname.toLowerCase() !== hostname) {
          callback(new Error("Publisher request attempted to resolve an unexpected host."));
          return;
        }
        const selected = addresses.find((entry) => !options?.family || entry.family === options.family) || addresses[0];
        if (options?.all) callback(null, addresses);
        else callback(null, selected.address, selected.family || isIP(selected.address));
      },
    });
    try {
      return await request(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/html, text/plain;q=0.9, */*;q=0.1", ...headers },
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: MAX_HTML_BYTES,
        maxBodyLength: MAX_HTML_BYTES,
        responseType: "text",
        validateStatus: () => true,
        proxy: false,
        httpsAgent: agent,
      });
    } finally {
      agent.destroy();
    }
  };

  const waitForHost = async (origin) => {
    const currentTime = now();
    const delay = Math.max(0, (nextRequestAt.get(origin) || 0) - currentTime.getTime());
    if (delay > maxWaitMs) return false;
    if (delay) await sleep(delay);
    return true;
  };

  const fetchRobots = async (url, resolvedHosts) => {
    const origin = url.origin;
    const cached = robotsCache.get(origin);
    if (cached && now().getTime() - cached.checkedAt < ROBOTS_CACHE_MS) return cached;
    if (!await waitForHost(origin)) return { status: "rate_limited", reason: "Publisher crawl-delay exceeds the safe wait limit." };
    const response = await requestUrl(`${origin}/robots.txt`, { Accept: "text/plain" }, resolvedHosts);
    const checkedAt = now();
    if (response.status === 404) {
      const policy = { rules: [], crawlDelayMs: DEFAULT_CRAWL_DELAY_MS, checkedAt };
      robotsCache.set(origin, policy);
      nextRequestAt.set(origin, checkedAt.getTime() + policy.crawlDelayMs);
      return policy;
    }
    if (response.status !== 200 || typeof response.data !== "string") {
      const retryAt = parseRetryAfter(response.headers?.["retry-after"], checkedAt);
      if (retryAt) nextRequestAt.set(origin, retryAt.getTime());
      return {
        status: response.status === 429 ? "rate_limited" : "unavailable",
        reason: response.status === 401 || response.status === 403
          ? "Publisher robots policy could not be accessed; retrieval is blocked."
          : `Publisher robots policy returned HTTP ${response.status}.`,
        retryAt,
      };
    }
    if (!/text\/plain/i.test(response.headers?.["content-type"] || "")) {
      return { status: "unavailable", reason: "Publisher robots policy was not returned as plain text." };
    }
    const policy = { ...parseRobots(response.data), checkedAt };
    robotsCache.set(origin, policy);
    nextRequestAt.set(origin, checkedAt.getTime() + policy.crawlDelayMs);
    return policy;
  };

  return async (source, { publisher = "", publishedAt } = {}) => {
    let url;
    try {
      url = new URL(source);
    } catch {
      return { status: "unavailable", reason: "Source URL is invalid." };
    }
    if (url.protocol !== "https:" || !approvedHosts.has(url.hostname.toLowerCase())
      || (url.port && url.port !== "443") || url.username || url.password) {
      return { status: "blocked", reason: "Source host is not on the strict publisher allowlist." };
    }
    const publicationTime = new Date(publishedAt);
    const checkedAt = now();
    if (Number.isNaN(publicationTime.getTime()) || publicationTime > checkedAt
      || checkedAt.getTime() - publicationTime.getTime() > MAX_SOURCE_AGE_MS) {
      return { status: "stale", reason: "Source publication time is missing, future-dated, or older than 48 hours." };
    }

    try {
      const originalHost = url.hostname.toLowerCase();
      const visited = new Set();
      const resolvedHosts = new Map();
      for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
        if (visited.has(url.toString())) return { status: "blocked", reason: "Publisher article redirect loop was stopped." };
        visited.add(url.toString());
        const policy = await fetchRobots(url, resolvedHosts);
        if (policy.status) return policy;
        if (!isAllowedByRobots(policy.rules, url)) {
          return { status: "blocked", reason: "Publisher robots.txt disallows access to this article." };
        }
        const origin = url.origin;
        const crawlDelayMs = Math.max(DEFAULT_CRAWL_DELAY_MS, policy.crawlDelayMs);
        const previousRequestAt = nextRequestAt.get(origin) || 0;
        const requestDelay = Math.max(0, previousRequestAt - now().getTime());
        if (requestDelay > maxWaitMs) {
          return { status: "rate_limited", reason: "Publisher crawl-delay exceeds the safe wait limit." };
        }
        if (requestDelay) await sleep(requestDelay);
        const response = await requestUrl(url.toString(), {}, resolvedHosts);
        const retrievedAt = now();
        nextRequestAt.set(origin, retrievedAt.getTime() + crawlDelayMs);
        if (response.status === 429) {
          const retryAt = parseRetryAfter(response.headers?.["retry-after"], retrievedAt);
          if (retryAt) nextRequestAt.set(origin, retryAt.getTime());
          return { status: "rate_limited", reason: "Publisher rate-limited the request; no retry was attempted.", retryAt };
        }
        if ([401, 402, 403, 451].includes(response.status)) {
          return { status: "blocked", reason: `Publisher denied access with HTTP ${response.status}.` };
        }
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers?.location;
          if (!location || redirectCount === 3) {
            return { status: "blocked", reason: "Publisher redirect could not be followed safely." };
          }
          const nextUrl = new URL(location, url);
          if (nextUrl.protocol !== "https:" || nextUrl.hostname.toLowerCase() !== originalHost
            || (nextUrl.port && nextUrl.port !== "443")
            || nextUrl.username || nextUrl.password) {
            return { status: "blocked", reason: "Cross-host or insecure publisher redirect was not followed." };
          }
          url = nextUrl;
          continue;
        }
        if (response.status !== 200 || typeof response.data !== "string") {
          return { status: "unavailable", reason: `Publisher article returned HTTP ${response.status}.` };
        }
        const contentType = response.headers?.["content-type"] || "";
        if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
          return { status: "unavailable", reason: "Publisher response was not HTML article content." };
        }
        if (Buffer.byteLength(response.data, "utf8") > MAX_HTML_BYTES) {
          return { status: "unavailable", reason: "Publisher article exceeds the configured retrieval size limit." };
        }
        if (isPaywalled(response.data)) {
          return { status: "blocked", reason: "Publisher page is marked as paywalled or subscriber-only." };
        }
        const { text, paragraphCount } = extractArticleText(response.data);
        if (text.length < MIN_ARTICLE_TEXT_LENGTH || paragraphCount < MIN_ARTICLE_PARAGRAPHS
          || text.length > 50000) {
          return { status: "insufficient", reason: "Accessible page did not expose sufficient full article text." };
        }
        const pagePublishedAt = extractPublishedAt(response.data, publicationTime);
        if (pagePublishedAt > retrievedAt || retrievedAt.getTime() - pagePublishedAt.getTime() > MAX_SOURCE_AGE_MS) {
          return { status: "stale", reason: "Publisher article timestamp is future-dated or older than 48 hours." };
        }
        return {
          status: "available",
          url: source,
          publisher,
          publishedAt: pagePublishedAt,
          retrievedAt,
          text,
          excerpt: text.slice(0, 500),
        };
      }
      return { status: "blocked", reason: "Publisher redirect limit was reached." };
    } catch (error) {
      if (error.code === "ERR_PRIVATE_ADDRESS") {
        return { status: "blocked", reason: "Publisher hostname resolved to a non-public IP address." };
      }
      return {
        status: "unavailable",
        reason: `Publisher article retrieval failed (${String(error.code || error.name || "Error").slice(0, 40)}).`,
      };
    }
  };
};

export const retrieveFullSourceArticle = createFullSourceRetriever();
