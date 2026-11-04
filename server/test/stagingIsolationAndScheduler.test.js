import test from "node:test";
import assert from "node:assert/strict";
import News from "../models/News.js";
import AuditLog from "../models/AuditLog.js";
import NewsAutomationConfig from "../models/NewsAutomationConfig.js";
import NewsAutomationLog from "../models/NewsAutomationLog.js";
import { connectToConfiguredDatabase, validateDatabaseEnvironment } from "../config/db.js";
import { updateAiNewsAutomationSettings } from "../controllers/aiNewsController.js";
import { sourceRetrievalRetry, runScheduledNewsAutomation } from "../services/newsAutomationService.js";

const makeQuery = (result) => ({
  sort() { return this; },
  select() { return this; },
  limit() { return this; },
  lean() { return Promise.resolve(result); },
  then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
});

const stagingDatabaseEnvironment = {
  NEWS_ENVIRONMENT: "staging",
  MONGO_URI: "mongodb+srv://staging.example/newsstore24-staging",
  MONGO_EXPECTED_HOST: "staging.example",
  MONGO_EXPECTED_DATABASE: "newsstore24-staging",
  MONGO_CLUSTER_ID: "cluster-staging",
  MONGO_STAGING_CLUSTER_ID: "cluster-staging",
  MONGO_PRODUCTION_HOST: "production.example",
  MONGO_PRODUCTION_CLUSTER_ID: "cluster-production",
};

test("database connections fail closed unless endpoint and trusted cluster identities are explicit", async () => {
  const legacyProductionUri = "mongodb+srv://production.example/newsstore24";
  assert.equal(validateDatabaseEnvironment({
    MONGO_URI: legacyProductionUri,
  }), legacyProductionUri, "existing production deployments do not require new MongoDB identity variables");
  assert.throws(() => validateDatabaseEnvironment({
    NEWS_ENVIRONMENT: "staging",
  }), /MONGO_URI must be configured/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_EXPECTED_HOST: "another.example",
  }), /does not match the explicitly configured MongoDB target/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_URI: "mongodb://staging.example:27018/newsstore24-staging",
  }), /does not match the explicitly configured MongoDB target/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_CLUSTER_ID: "cluster-production",
  }), /distinct, independently provisioned cluster/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_STAGING_CLUSTER_ID: "",
  }), /staging\/production cluster identities/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_STAGING_CLUSTER_ID: "unverified-cluster",
  }), /distinct, independently provisioned cluster/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_URI: "mongodb+srv://production.example/newsstore24-staging",
    MONGO_EXPECTED_HOST: "production.example",
  }), /distinct, independently provisioned cluster/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_URI: "https://staging.example/newsstore24-staging",
  }), /must use MongoDB/);
  assert.throws(() => validateDatabaseEnvironment({
    ...stagingDatabaseEnvironment,
    MONGO_EXPECTED_DATABASE: "different-db",
  }), /does not match the explicitly configured MongoDB target/);
  assert.equal(validateDatabaseEnvironment(stagingDatabaseEnvironment), stagingDatabaseEnvironment.MONGO_URI);

  assert.throws(() => connectToConfiguredDatabase({
    environment: { ...stagingDatabaseEnvironment, MONGO_STAGING_CLUSTER_ID: "" },
    connect: () => assert.fail("connector must not run with an invalid environment"),
  }), /MongoDB safety configuration is incomplete/);

  const productionEnvironment = {
    NEWS_ENVIRONMENT: "production",
    MONGO_URI: "mongodb+srv://production.example/newsstore24",
    MONGO_EXPECTED_HOST: "production.example",
    MONGO_EXPECTED_DATABASE: "newsstore24",
    MONGO_CLUSTER_ID: "cluster-production",
    MONGO_PRODUCTION_HOST: "production.example",
    MONGO_PRODUCTION_CLUSTER_ID: "cluster-production",
  };
  assert.equal(validateDatabaseEnvironment(productionEnvironment), productionEnvironment.MONGO_URI);
  assert.throws(() => validateDatabaseEnvironment({
    ...productionEnvironment,
    MONGO_CLUSTER_ID: "untrusted-cluster",
  }), /does not match the explicit production cluster identity/);
});

test("source retrieval retries use bounded exponential delays and stop for permanent failures", () => {
  const now = new Date("2026-11-04T12:00:00.000Z");
  assert.equal(sourceRetrievalRetry({ status: "unavailable", attempts: 1, now }).toISOString(), "2026-11-04T12:05:00.000Z");
  assert.equal(sourceRetrievalRetry({ status: "rate_limited", attempts: 2, now }).toISOString(), "2026-11-04T12:10:00.000Z");
  const retryAfter = new Date("2026-11-04T12:02:00.000Z");
  assert.equal(sourceRetrievalRetry({ status: "rate_limited", attempts: 1, now, retryAt: retryAfter }), retryAfter);
  for (const status of ["blocked", "stale", "insufficient"]) {
    assert.equal(sourceRetrievalRetry({ status, attempts: 1, now }), null, `${status} is permanent`);
  }
  assert.equal(sourceRetrievalRetry({ status: "unavailable", attempts: 3, now }), null);
  assert.equal(sourceRetrievalRetry({ status: null, attempts: 1, now }), null);
});

test("scheduler lease prevents overlap and permits recovery once the persisted run time is due", async (t) => {
  const initialTime = new Date("2026-11-04T12:00:00.000Z");
  const dueAfterRestart = new Date(initialTime.getTime() + 60 * 60 * 1000);
  let now = new Date(initialTime.getTime() + 10 * 60 * 1000);
  const config = {
    enabled: true,
    frequencyMinutes: 60,
    nextRunAt: initialTime,
    leaseUntil: new Date(initialTime.getTime() + 20 * 60 * 1000),
  };
  const updates = [];
  const logs = [];

  t.mock.method(NewsAutomationConfig, "findOne", () => makeQuery({ ...config }));
  t.mock.method(NewsAutomationConfig, "findOneAndUpdate", (filter, update) => {
    assert.equal(filter.$or[1].leaseUntil.$lte.getTime() <= now.getTime(), true);
    if (config.leaseUntil > now) return makeQuery(null);
    config.nextRunAt = update.$set.nextRunAt;
    config.leaseUntil = update.$set.leaseUntil;
    return makeQuery({ ...config });
  });
  t.mock.method(NewsAutomationConfig, "updateOne", async (_filter, update) => {
    updates.push(update.$set);
    if (update.$set.leaseUntil === null) config.leaseUntil = null;
    return { modifiedCount: 1 };
  });
  t.mock.method(NewsAutomationLog, "create", async (entry) => {
    logs.push(entry);
    return entry;
  });
  t.mock.method(News, "find", () => makeQuery([]));

  const activeLease = await runScheduledNewsAutomation({
    now,
    refreshNews: async () => { throw new Error("A second worker must not overlap the active lease."); },
  });
  assert.deepEqual(activeLease, { skipped: true });
  assert.equal(logs.length, 0);

  now = dueAfterRestart;
  config.nextRunAt = dueAfterRestart;
  const recovered = await runScheduledNewsAutomation({
    now,
    refreshNews: async () => ({ unavailable: true, feedStatuses: [] }),
  });
  assert.equal(recovered.skipped, false);
  assert.equal(logs.some((entry) => entry.event === "automation_run" && entry.status === "started"), true);
  assert.equal(updates.some((update) => update.lastRunStatus === "completed"), true);
  assert.equal(config.leaseUntil, null, "the lease is cleared in finally after successful recovery");
});

test("saving automation settings does not release a running scheduler lease", async (t) => {
  const startedAt = new Date();
  const config = {
    _id: "automation-config",
    key: "ai-news-automation",
    enabled: true,
    mode: "automatic",
    frequencyMinutes: 60,
    allowedCategories: ["World"],
    minimumQualityScore: 85,
    requireSourceVerification: true,
    requireSeoMetadata: true,
    requireArticleCompleteness: true,
    nextRunAt: startedAt,
    leaseUntil: null,
    lastRunStatus: "never",
  };
  let releaseRefresh;
  let refreshStarted;
  const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
  const enteredRefresh = new Promise((resolve) => { refreshStarted = resolve; });
  const runAt = new Date(startedAt.getTime() + 1);
  const duplicateRunAt = new Date(Date.now() + 60 * 1000);

  t.mock.method(NewsAutomationConfig, "findOne", () => makeQuery({ ...config }));
  t.mock.method(NewsAutomationConfig, "findOneAndUpdate", (filter, update) => {
    if (filter.$or) {
      if (config.leaseUntil && config.leaseUntil > filter.$or[1].leaseUntil.$lte) return makeQuery(null);
      config.nextRunAt = update.$set.nextRunAt;
      config.leaseUntil = update.$set.leaseUntil;
      return makeQuery({ ...config });
    }
    assert.equal(Object.hasOwn(update.$set, "leaseUntil"), false);
    Object.assign(config, update.$set);
    return makeQuery({ ...config });
  });
  t.mock.method(NewsAutomationConfig, "updateOne", async (_filter, update) => {
    Object.assign(config, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(NewsAutomationLog, "create", async (entry) => entry);
  t.mock.method(AuditLog, "create", async (entry) => entry);
  t.mock.method(News, "find", () => makeQuery([]));

  let refreshCalls = 0;
  const firstRun = runScheduledNewsAutomation({
    now: runAt,
    refreshNews: async () => {
      refreshCalls += 1;
      refreshStarted();
      await refreshGate;
      return { unavailable: true, feedStatuses: [] };
    },
  });
  await enteredRefresh;

  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await updateAiNewsAutomationSettings({
    body: {
      enabled: true,
      mode: "automatic",
      frequencyMinutes: 60,
      allowedCategories: ["World"],
      minimumQualityScore: 85,
      requireSourceVerification: true,
      requireSeoMetadata: true,
      requireArticleCompleteness: true,
    },
    user: { _id: "admin-id" },
  }, response);
  assert.equal(response.statusCode, 200);
  assert.ok(config.leaseUntil > duplicateRunAt, "settings save preserves the current lease");

  const secondRun = await runScheduledNewsAutomation({
    now: duplicateRunAt,
    refreshNews: async () => {
      refreshCalls += 1;
      throw new Error("A second worker must not claim the active job.");
    },
  });
  assert.deepEqual(secondRun, { skipped: true });
  assert.equal(refreshCalls, 1);

  releaseRefresh();
  const completedRun = await firstRun;
  assert.equal(completedRun.skipped, false);
});

test("an expired worker cannot release a replacement worker's scheduler lease", async (t) => {
  const firstTime = new Date("2026-11-04T12:00:00.000Z");
  const config = {
    key: "ai-news-automation",
    enabled: true,
    frequencyMinutes: 60,
    nextRunAt: firstTime,
    leaseUntil: null,
  };
  const firstClaimLease = new Date(firstTime.getTime() + 20 * 60 * 1000);
  const secondRunAt = new Date(firstTime.getTime() + 60 * 60 * 1000);
  let releaseFirst;
  let releaseSecond;
  let firstEntered;
  let secondEntered;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
  const firstStarted = new Promise((resolve) => { firstEntered = resolve; });
  const secondStarted = new Promise((resolve) => { secondEntered = resolve; });

  t.mock.method(NewsAutomationConfig, "findOne", () => makeQuery({ ...config }));
  t.mock.method(NewsAutomationConfig, "findOneAndUpdate", (_filter, update) => {
    config.nextRunAt = update.$set.nextRunAt;
    config.leaseUntil = update.$set.leaseUntil;
    return makeQuery({ ...config });
  });
  t.mock.method(NewsAutomationConfig, "updateOne", async (filter, update) => {
    if (update.$set.leaseUntil === null && config.leaseUntil?.getTime() === filter.leaseUntil?.getTime()) {
      config.leaseUntil = null;
    }
    return { modifiedCount: 1 };
  });
  t.mock.method(NewsAutomationLog, "create", async (entry) => entry);
  t.mock.method(News, "find", () => makeQuery([]));

  const firstRun = runScheduledNewsAutomation({
    now: firstTime,
    refreshNews: async () => {
      firstEntered();
      await firstGate;
      return { unavailable: true, feedStatuses: [] };
    },
  });
  await firstStarted;
  assert.equal(config.leaseUntil.getTime(), firstClaimLease.getTime());

  const secondRun = runScheduledNewsAutomation({
    now: secondRunAt,
    refreshNews: async () => {
      secondEntered();
      await secondGate;
      return { unavailable: true, feedStatuses: [] };
    },
  });
  await secondStarted;
  const replacementLease = new Date(config.leaseUntil);
  assert.ok(replacementLease > firstClaimLease);

  releaseFirst();
  await firstRun;
  assert.equal(config.leaseUntil.getTime(), replacementLease.getTime());

  releaseSecond();
  await secondRun;
  assert.equal(config.leaseUntil, null);
});
