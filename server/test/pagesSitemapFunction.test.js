import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet } from "../../functions/sitemap-news.xml.js";

test("Pages sitemap function fails closed without an explicit runtime target and API", async (t) => {
  let fetchCalled = false;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCalled = true;
    return new Response("unexpected");
  });

  const missing = await onRequestGet({ env: {} });
  assert.equal(missing.status, 503);
  assert.match(await missing.text(), /not configured/);

  const productionApiForStaging = await onRequestGet({
    env: {
      NEWS_BUILD_TARGET: "staging",
      NEWS_API_URL: "https://newsstore24-1.onrender.com/api",
    },
  });
  assert.equal(productionApiForStaging.status, 503);
  assert.equal(fetchCalled, false);
});

test("Pages staging sitemap function requests only its explicit staging API and preserves response", async (t) => {
  let requestedUrl;
  let requestedOptions;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requestedUrl = String(url);
    requestedOptions = options;
    return new Response("<urlset><url /></urlset>", {
      status: 206,
      headers: { "Content-Type": "application/xml; charset=utf-8" },
    });
  });

  const response = await onRequestGet({
    env: {
      NEWS_BUILD_TARGET: "staging",
      NEWS_API_URL: "https://staging-api.example/api",
    },
  });

  assert.equal(requestedUrl, "https://staging-api.example/api/news/sitemap.xml");
  assert.equal(requestedOptions.redirect, "manual");
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Type"), "application/xml; charset=utf-8");
  assert.match(await response.text(), /<urlset>/);
});
