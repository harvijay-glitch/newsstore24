import test from "node:test";
import assert from "node:assert/strict";
import { createFullSourceRetriever } from "../services/fullSourceRetrievalService.js";

const now = new Date("2026-11-04T12:00:00.000Z");
const sourceUrl = "https://www.cnbc.com/2026/11/04/fed-update.html";
const publisherText = [
  "The Federal Reserve announced its monetary policy decision after a scheduled meeting on Wednesday. Officials said the change followed their review of recent economic conditions and financial data.",
  "The statement described the committee's assessment of inflation, employment, and risks to the economic outlook. It did not provide a forecast beyond the information included in the published statement.",
  "The central bank said its decision takes effect according to its published schedule. The report includes background on the decision and links to the official statement for readers.",
].join("");
const articleHtml = `<html><head><title>Federal Reserve decision</title></head><body><article>
  <p>${publisherText.slice(0, 180)}</p>
  <p>${publisherText.slice(180, 360)}</p>
  <p>${publisherText.slice(360)}</p>
</article></body></html>`;
const htmlResponse = (data = articleHtml, status = 200, headers = { "content-type": "text/html; charset=utf-8" }) => ({
  status,
  data,
  headers,
});
const sourceOptions = { publisher: "CNBC", publishedAt: new Date(now.getTime() - 10 * 60 * 1000) };
const createMockedRetriever = (options = {}) => createFullSourceRetriever({
  resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
  ...options,
});

test("retrieves accessible full publisher article text after robots permission and crawl delay", async () => {
  let clock = now.getTime();
  const calls = [];
  const waits = [];
  const retrieve = createMockedRetriever({
    now: () => new Date(clock),
    sleep: async (milliseconds) => {
      waits.push(milliseconds);
      clock += milliseconds;
    },
    request: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/robots.txt")) {
        return htmlResponse("User-agent: *\nDisallow: /private\nCrawl-delay: 2", 200, { "content-type": "text/plain" });
      }
      return htmlResponse();
    },
  });

  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "available");
  assert.equal(result.url, sourceUrl);
  assert.equal(result.publisher, "CNBC");
  assert.equal(result.text.includes("Federal Reserve announced its monetary policy decision"), true);
  assert.equal(result.text.length > 500, true);
  assert.equal(result.retrievedAt.getTime(), now.getTime() + 2000);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ options }) => options.maxRedirects === 0
    && options.timeout === 10000
    && options.maxContentLength === 3 * 1024 * 1024
    && options.proxy === false));
  assert.ok(calls.every(({ options }) => Boolean(options.httpsAgent)));
  assert.ok(waits.includes(2000));
});

test("does not fetch an article disallowed by publisher robots.txt", async () => {
  const calls = [];
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => {
      calls.push(url);
      return url.endsWith("/robots.txt")
        ? htmlResponse("User-agent: *\nDisallow: /2026/11/04/", 200, { "content-type": "text/plain" })
        : htmlResponse();
    },
  });

  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /robots\.txt disallows/i);
  assert.equal(calls.length, 1);
});

test("applies the matching crawler-specific robots group instead of the wildcard group", async () => {
  let articleRequests = 0;
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => {
      if (url.endsWith("/robots.txt")) {
        return htmlResponse(
          "User-agent: *\nAllow: /2026/11/04/\n\nUser-agent: NewsStore24SourceVerifier\nDisallow: /2026/11/04/",
          200,
          { "content-type": "text/plain" }
        );
      }
      articleRequests += 1;
      return htmlResponse();
    },
  });
  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "blocked");
  assert.equal(articleRequests, 0);
});

test("blocks paywalls, access-denied responses, and redirects without bypassing restrictions", async () => {
  for (const response of [
    htmlResponse("<html><body>Sign in</body></html>", 403),
    htmlResponse(`<div data-testid="subscriber-only"></div>${articleHtml}`),
    htmlResponse(`<script>{"isAccessibleForFree":false}</script>${articleHtml}`),
    htmlResponse("", 302, { location: "https://paywall.example/another-article" }),
  ]) {
    let articleRequests = 0;
    const retrieve = createMockedRetriever({
      now: () => now,
      sleep: async () => {},
      request: async (url) => {
        if (url.endsWith("/robots.txt")) return htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" });
        articleRequests += 1;
        return response;
      },
    });
    const result = await retrieve(sourceUrl, sourceOptions);
    assert.notEqual(result.status, "available");
    assert.equal(articleRequests, 1, "the restricted response is not retried or redirected");
  }
});

test("does not treat a partial or non-article page as a full source", async () => {
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => url.endsWith("/robots.txt")
      ? htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" })
      : htmlResponse("<article><p>This is only a short snippet and not a complete publisher article.</p></article>"),
  });
  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "insufficient");
});

test("HTML extraction excludes script and navigation text while retaining article paragraphs", async () => {
  const page = `<html><body>
    <script><p>${"Injected script text must not be used. ".repeat(20)}</p></script>
    <nav><p>${"Navigation text must not be treated as reporting. ".repeat(20)}</p></nav>
    <article>${articleHtml.match(/<article>([\s\S]*?)<\/article>/i)[1]}</article>
  </body></html>`;
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => url.endsWith("/robots.txt")
      ? htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" })
      : htmlResponse(page),
  });
  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "available");
  assert.match(result.text, /Federal Reserve announced its monetary policy decision/);
  assert.doesNotMatch(result.text, /Injected script text|Navigation text/);
});

test("uses publisher page publication metadata and rejects stale page timestamps", async () => {
  const retrieveWithPage = (page) => createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => url.endsWith("/robots.txt")
      ? htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" })
      : htmlResponse(page),
  });
  const publishedAt = new Date(now.getTime() - 20 * 60 * 1000);
  const currentPage = articleHtml.replace(
    "<head>",
    `<head><meta content="${publishedAt.toISOString()}" property="article:published_time">`
  );
  const current = await retrieveWithPage(currentPage)(sourceUrl, sourceOptions);
  assert.equal(current.status, "available");
  assert.equal(current.publishedAt.toISOString(), publishedAt.toISOString());

  const staleDate = new Date(now.getTime() - 49 * 60 * 60 * 1000);
  const stalePage = articleHtml.replace(
    "<head>",
    `<head><meta property="article:published_time" content="${staleDate.toISOString()}">`
  );
  const stale = await retrieveWithPage(stalePage)(sourceUrl, sourceOptions);
  assert.equal(stale.status, "stale");
});

test("follows only same-host redirects and checks robots rules on the final path", async () => {
  const calls = [];
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => {
      calls.push(url);
      if (url.endsWith("/robots.txt")) {
        return htmlResponse("User-agent: *\nAllow: /\nDisallow: /canonical/private", 200, { "content-type": "text/plain" });
      }
      if (url === sourceUrl) return htmlResponse("", 301, { location: "/canonical/article" });
      return htmlResponse();
    },
  });

  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "available");
  assert.equal(result.url, sourceUrl);
  assert.ok(calls.includes("https://www.cnbc.com/canonical/article"));
  assert.equal(calls.some((url) => url.includes("paywall.example")), false);

  const blocked = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => {
      if (url.endsWith("/robots.txt")) {
        return htmlResponse("User-agent: *\nAllow: /\nDisallow: /canonical/", 200, { "content-type": "text/plain" });
      }
      if (url === sourceUrl) return htmlResponse("", 301, { location: "/canonical/article" });
      return htmlResponse();
    },
  });
  const denied = await blocked(sourceUrl, sourceOptions);
  assert.equal(denied.status, "blocked");
  assert.match(denied.reason, /robots\.txt disallows/i);
});

test("fails closed for stale sources, disallowed hosts, and unavailable robots policy", async () => {
  let requestCount = 0;
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async () => {
      requestCount += 1;
      return htmlResponse();
    },
  });
  const stale = await retrieve(sourceUrl, {
    ...sourceOptions,
    publishedAt: new Date(now.getTime() - 49 * 60 * 60 * 1000),
  });
  assert.equal(stale.status, "stale");
  assert.equal(requestCount, 0);

  const disallowed = await retrieve("https://publisher-unknown.example/article", sourceOptions);
  assert.equal(disallowed.status, "blocked");
  assert.equal(requestCount, 0);

  const robotsUnavailable = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async () => htmlResponse("", 503),
  });
  const unavailable = await robotsUnavailable(sourceUrl, sourceOptions);
  assert.equal(unavailable.status, "unavailable");
});

test("honors Retry-After from publisher rate limits without retrying", async () => {
  let articleRequests = 0;
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url) => {
      if (url.endsWith("/robots.txt")) return htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" });
      articleRequests += 1;
      return htmlResponse("", 429, { "retry-after": "120" });
    },
  });

  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "rate_limited");
  assert.equal(result.retryAt.toISOString(), "2026-11-04T12:02:00.000Z");
  assert.equal(articleRequests, 1);
});

test("rejects private, loopback, link-local, reserved, and mixed DNS answers before HTTP requests", async () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.1.2", "192.168.1.1", "169.254.1.1", "224.0.0.1", "::1", "fe80::1", "fc00::1", "2001::1"]) {
    let requestCount = 0;
    const retrieve = createFullSourceRetriever({
      resolveHost: async () => [{ address, family: address.includes(":") ? 6 : 4 }],
      now: () => now,
      sleep: async () => {},
      request: async () => {
        requestCount += 1;
        return htmlResponse();
      },
    });
    const result = await retrieve(sourceUrl, sourceOptions);
    assert.equal(result.status, "blocked", `${address} must be blocked`);
    assert.equal(requestCount, 0, "private DNS answers must be rejected before making a request");
  }

  const mixed = createFullSourceRetriever({
    resolveHost: async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.2", family: 4 },
    ],
    now: () => now,
    sleep: async () => {},
    request: async () => {
      throw new Error("No request should occur for a mixed public/private DNS answer.");
    },
  });
  assert.equal((await mixed(sourceUrl, sourceOptions)).status, "blocked");
});

test("pins each allowed publisher host to its checked public DNS answer through redirects", async () => {
  const calls = [];
  const resolvedHosts = [];
  const retrieve = createFullSourceRetriever({
    resolveHost: async (hostname) => {
      resolvedHosts.push(hostname);
      return [{ address: "93.184.216.34", family: 4 }];
    },
    now: () => now,
    sleep: async () => {},
    request: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/robots.txt")) return htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" });
      if (url === sourceUrl) return htmlResponse("", 301, { location: "/canonical/article" });
      return htmlResponse();
    },
  });

  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "available");
  assert.deepEqual(resolvedHosts, ["www.cnbc.com"], "the host is resolved once per retrieval and reused for robots, article, and redirect requests");
  const articleRequest = calls.find(({ url }) => url === sourceUrl);
  const pinnedAddresses = await new Promise((resolve, reject) => {
    articleRequest.options.httpsAgent.options.lookup("www.cnbc.com", { all: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve(addresses);
    });
  });
  assert.deepEqual(pinnedAddresses, [{ address: "93.184.216.34", family: 4 }]);
});

test("does not retry transient HTTP failures and enforces response content type and size", async () => {
  for (const response of [
    htmlResponse("", 503),
    htmlResponse("not html", 200, { "content-type": "text/plain" }),
    htmlResponse("x".repeat(3 * 1024 * 1024 + 1), 200, { "content-type": "text/html" }),
  ]) {
    let articleRequests = 0;
    const retrieve = createMockedRetriever({
      now: () => now,
      sleep: async () => {},
      request: async (url) => {
        if (url.endsWith("/robots.txt")) return htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" });
        articleRequests += 1;
        return response;
      },
    });
    const result = await retrieve(sourceUrl, sourceOptions);
    assert.notEqual(result.status, "available");
    assert.equal(articleRequests, 1, "source retrieval performs no automatic retry");
  }
});

test("publisher request timeouts fail closed without retrying", async () => {
  let articleRequests = 0;
  const retrieve = createMockedRetriever({
    now: () => now,
    sleep: async () => {},
    request: async (url, options) => {
      if (url.endsWith("/robots.txt")) return htmlResponse("User-agent: *\nAllow: /", 200, { "content-type": "text/plain" });
      articleRequests += 1;
      assert.equal(options.timeout, 10000);
      const error = new Error("Mock timeout");
      error.code = "ECONNABORTED";
      throw error;
    },
  });
  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "unavailable");
  assert.equal(articleRequests, 1);
  assert.match(result.reason, /ECONNABORTED/);
});

test("publisher DNS lookups time out before any HTTP request", async () => {
  let requestCount = 0;
  const retrieve = createFullSourceRetriever({
    resolveHost: () => new Promise(() => {}),
    dnsTimeoutMs: 1,
    now: () => now,
    request: async () => {
      requestCount += 1;
      return htmlResponse();
    },
  });
  const result = await retrieve(sourceUrl, sourceOptions);
  assert.equal(result.status, "unavailable");
  assert.match(result.reason, /ETIMEDOUT/);
  assert.equal(requestCount, 0);
});
