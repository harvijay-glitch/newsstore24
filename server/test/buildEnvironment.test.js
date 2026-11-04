import test from "node:test";
import assert from "node:assert/strict";
import { getTargetSiteArticlePaths, validateBuildEnvironment } from "../../scripts/build-environment.js";

const stagingEnvironment = {
  VITE_BUILD_TARGET: "staging",
  VITE_API_URL: "https://staging-api.example/api",
  VITE_SITE_URL: "https://staging-site.example",
};

test("builds require an explicit target and API/site endpoints", () => {
  assert.throws(() => validateBuildEnvironment({}), /VITE_BUILD_TARGET/);
  assert.throws(() => validateBuildEnvironment({
    VITE_BUILD_TARGET: "staging",
    VITE_SITE_URL: stagingEnvironment.VITE_SITE_URL,
  }), /VITE_API_URL/);
  assert.throws(() => validateBuildEnvironment({
    ...stagingEnvironment,
    VITE_SITE_URL: undefined,
  }), /VITE_SITE_URL/);
});

test("staging builds reject the known production API and canonical domain", () => {
  assert.throws(() => validateBuildEnvironment({
    ...stagingEnvironment,
    VITE_API_URL: "https://newsstore24-1.onrender.com/api",
  }), /known production API/);
  assert.throws(() => validateBuildEnvironment({
    ...stagingEnvironment,
    VITE_SITE_URL: "https://www.newsstore24.com",
  }), /known production API or production site URL/);
});

test("staging build config accepts explicit non-production HTTPS endpoints", () => {
  assert.deepEqual(validateBuildEnvironment(stagingEnvironment), {
    target: "staging",
    apiUrl: stagingEnvironment.VITE_API_URL,
    siteUrl: stagingEnvironment.VITE_SITE_URL,
  });
});

test("build API URLs cannot contain credentials or non-HTTPS protocols", () => {
  assert.throws(() => validateBuildEnvironment({
    ...stagingEnvironment,
    VITE_API_URL: "http://staging.example/api",
  }), /absolute HTTPS/);
  assert.throws(() => validateBuildEnvironment({
    ...stagingEnvironment,
    VITE_API_URL: "https://user:password@staging.example/api",
  }), /without embedded credentials/);
});

test("prerender accepts only sitemap article URLs belonging to the configured site", () => {
  const sitemap = `<urlset>
    <url><loc>https://staging-site.example/article/staging-story</loc></url>
    <url><loc>https://staging-site.example/world</loc></url>
  </urlset>`;
  assert.deepEqual(getTargetSiteArticlePaths(sitemap, stagingEnvironment.VITE_SITE_URL), ["/article/staging-story"]);
  assert.throws(() => getTargetSiteArticlePaths(
    `<urlset><url><loc>https://www.newsstore24.com/article/live-story</loc></url></urlset>`,
    stagingEnvironment.VITE_SITE_URL,
  ), /outside VITE_SITE_URL/);
});
