import test from "node:test";
import assert from "node:assert/strict";
import News from "../models/News.js";
import { generateAndStoreArticleImage } from "../services/aiImageService.js";

test("AI cover generation stores the image and alt text through injected mock services", async (t) => {
  const updates = [];
  t.mock.method(News, "updateOne", async (filter, update) => {
    updates.push({ filter, update });
    return { acknowledged: true };
  });
  let stored;
  const result = await generateAndStoreArticleImage({
    _id: "test-article-id",
    title: "Test article",
    description: "A mocked article description.",
    category: "Technology",
  }, {
    apiKey: "test-only",
    requestImage: async (url, body, options) => {
      assert.match(url, /\/images\/generations$/);
      assert.equal(body.output_format, "webp");
      assert.equal(options.headers.Authorization, "Bearer test-only");
      return { data: { data: [{ b64_json: "aW1hZ2U=" }] } };
    },
    storeImage: async (image) => {
      stored = image;
      return "mock-image-id";
    },
  });

  assert.equal(result.status, "completed");
  assert.equal(result.generatedImageUrl, "/api/news/image/mock-image-id");
  assert.equal(stored.articleId, "test-article-id");
  assert.equal(stored.bytes.toString(), "image");
  assert.equal(updates[0].update.$set.generatedImageStatus, "processing");
  assert.equal(updates[1].update.$set.generatedImageStatus, "completed");
  assert.equal(updates[1].update.$set.generatedImageAlt, "Editorial cover image for Test article");
});

test("AI cover failure is recorded without an external request", async (t) => {
  const updates = [];
  t.mock.method(News, "updateOne", async (filter, update) => {
    updates.push(update);
    return { acknowledged: true };
  });
  const result = await generateAndStoreArticleImage({
    _id: "test-article-id",
    title: "Test article",
    description: "A mocked article description.",
  }, {
    apiKey: "test-only",
    requestImage: async () => { throw new Error("mock provider failure"); },
    storeImage: async () => assert.fail("Storage must not run after provider failure"),
  });
  assert.equal(result.status, "failed");
  assert.equal(updates.at(-1).$set.generatedImageStatus, "failed");
  assert.match(updates.at(-1).$set.generatedImageError, /mock provider failure/);
});
