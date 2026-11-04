import test from "node:test";
import assert from "node:assert/strict";
import {
  claimVerificationRetry,
  validatePersistedClaimVerification,
  verifyArticleClaims,
} from "../services/claimVerificationService.js";

const now = new Date("2026-11-04T12:00:00.000Z");
const claimText = "The Federal Reserve cut rates by 0.25% on November 4, 2026.";
const sources = [
  {
    title: "Federal Reserve update",
    publisher: "BBC News",
    url: "https://www.bbc.co.uk/news/business/fed-update",
    publishedAt: new Date(now.getTime() - 30 * 60 * 1000),
    retrievedAt: now,
    retrievalStatus: "available",
    text: `${claimText} The central bank explained the decision in its statement. ${"Additional reporting context for this isolated verification fixture. ".repeat(12)}`,
  },
  {
    title: "Federal Reserve decision",
    publisher: "CNBC",
    url: "https://www.cnbc.com/2026/11/04/fed-update.html",
    publishedAt: new Date(now.getTime() - 20 * 60 * 1000),
    retrievedAt: now,
    retrievalStatus: "available",
    text: `${claimText} The Federal Reserve published the decision today. ${"Independent reporting context for this isolated verification fixture. ".repeat(12)}`,
  },
];
const article = (content = claimText) => ({
  title: "Federal Reserve rate decision",
  description: "The Federal Reserve cut rates by 0.25% on November 4, 2026.",
  content: `<p>${content}</p><p><strong>Sources</strong></p><ul><li>Publisher links</li></ul>`,
  sourceEvidence: sources,
});
const providerResponse = (claim = claimText, evidence = sources.map((source) => ({
  sourceUrl: source.url,
  quote: claim,
  stance: "supports",
})), conflicts = false) => ({
  conflicts,
  claims: [{ text: claim, evidence }],
});

test("accepts a claim only with exact, recent excerpts from independent publishers", async () => {
  const testArticle = article();
  testArticle.title = claimText;
  testArticle.description = claimText;
  const result = await verifyArticleClaims(testArticle, {
    now,
    provider: async ({ claims, sources: supplied }) => {
      assert.deepEqual(claims, [claimText]);
      assert.equal(supplied.length, 2);
      return providerResponse();
    },
  });
  assert.equal(result.status, "passed");
  assert.equal(result.claims[0].status, "supported");
  assert.equal(result.claims[0].evidence.length, 2);
  const persistedArticle = {
    ...testArticle,
    sourceEvidence: sources.map((source) => {
      const excerpts = result.claims[0].evidence
        .filter((evidence) => evidence.sourceUrl === source.url)
        .map((evidence) => evidence.quote);
      return { ...source, text: excerpts.join("\n"), excerpts };
    }),
    claimVerification: result,
  };
  assert.equal(persistedArticle.sourceEvidence[0].text.includes("central bank explained"), false);
  assert.equal(validatePersistedClaimVerification(persistedArticle, now).allowed, true);
});

test("rejects unsupported claims and fabricated quote/statistic evidence", async () => {
  const unsupported = await verifyArticleClaims(article(), {
    now,
    provider: async () => providerResponse(claimText, []),
  });
  assert.equal(unsupported.status, "failed");
  assert.match(unsupported.failures.join(" "), /two independent/);

  const fabricatedQuote = '"The Fed secretly promised three more cuts," officials said.';
  const fabricated = await verifyArticleClaims(article(fabricatedQuote), {
    now,
    provider: async ({ claims }) => ({
      conflicts: false,
      claims: claims.map((claim) => ({
        text: claim,
        evidence: sources.map((source) => ({
          sourceUrl: source.url,
          quote: `${claimText} The central bank explained its statement.`,
          stance: "supports",
        })),
      })),
    }),
  });
  assert.equal(fabricated.status, "failed");
  assert.ok(fabricated.failures.some((failure) => /exact span|material claim terms/i.test(failure)));
});

test("rejects conflicting reports and does not infer a consensus", async () => {
  const conflictingSources = [
    sources[0],
    {
      ...sources[1],
      text: `The Federal Reserve did not cut rates on November 4, 2026. ${"Contradictory independent reporting context for this isolated verification fixture. ".repeat(12)}`,
    },
  ];
  const conflictingEvidence = [
    { sourceUrl: conflictingSources[0].url, quote: claimText, stance: "supports" },
    { sourceUrl: conflictingSources[1].url, quote: conflictingSources[1].text, stance: "contradicts" },
  ];
  const result = await verifyArticleClaims({ ...article(), sourceEvidence: conflictingSources }, {
    now,
    provider: async () => providerResponse(claimText, conflictingEvidence, true),
  });
  assert.equal(result.status, "failed");
  assert.ok(result.failures.some((failure) => /conflicting/i.test(failure)));
});

test("rejects evidence whose negation reverses the article claim", async () => {
  const negatedSources = sources.map((source) => ({
    ...source,
    text: `The Federal Reserve did not cut rates by 0.25% on November 4, 2026. ${"Contradictory full-source context for this test. ".repeat(15)}`,
  }));
  const result = await verifyArticleClaims({ ...article(), sourceEvidence: negatedSources }, {
    now,
    provider: async () => providerResponse(claimText, negatedSources.map((source) => ({
      sourceUrl: source.url,
      quote: source.text,
      stance: "supports",
    }))),
  });
  assert.equal(result.status, "failed");
  assert.ok(result.failures.some((failure) => /conflicting negation/i.test(failure)));
});

test("rejects duplicate provider claim mappings and persisted verification failures", async () => {
  const duplicatedClaim = { text: claimText, evidence: sources.map((source) => ({
    sourceUrl: source.url,
    quote: claimText,
    stance: "supports",
  })) };
  const result = await verifyArticleClaims(article(), {
    now,
    provider: async () => ({ conflicts: false, claims: [duplicatedClaim, duplicatedClaim] }),
  });
  assert.equal(result.status, "failed");
  assert.ok(result.failures.some((failure) => /duplicate entries/i.test(failure)));

  const persisted = {
    ...article(),
    claimVerification: {
      status: "passed",
      claims: result.claims,
      failures: [],
    },
  };
  assert.equal(validatePersistedClaimVerification(persisted, now).allowed, false);
});

test("rejects omitted or irrelevant source mappings instead of assuming no conflict", async () => {
  const missingSource = await verifyArticleClaims(article(), {
    now,
    provider: async () => providerResponse(claimText, [{
      sourceUrl: sources[0].url,
      quote: claimText,
      stance: "supports",
    }]),
  });
  assert.equal(missingSource.status, "failed");
  assert.ok(missingSource.failures.some((failure) => /classify every supplied source/i.test(failure)));

  const unclassified = await verifyArticleClaims(article(), {
    now,
    provider: async () => providerResponse(claimText, [
      { sourceUrl: sources[0].url, quote: claimText, stance: "supports" },
      { sourceUrl: sources[1].url, quote: "", stance: "irrelevant" },
    ]),
  });
  assert.equal(unclassified.status, "failed");
  assert.ok(unclassified.failures.some((failure) => /does not support/i.test(failure)));
});

test("rejects stale, absent, unapproved and non-exact source evidence", async () => {
  const oldSources = sources.map((source) => ({
    ...source,
    publishedAt: new Date(now.getTime() - 49 * 60 * 60 * 1000),
  }));
  const stale = await verifyArticleClaims({ ...article(), sourceEvidence: oldSources }, {
    now,
    provider: async () => providerResponse(),
  });
  assert.equal(stale.status, "failed");
  assert.ok(stale.failures.some((failure) => /older than 48 hours/i.test(failure)));

  const summaryOnly = sources.map((source) => {
    const record = { ...source };
    delete record.retrievedAt;
    delete record.retrievalStatus;
    return record;
  });
  const unavailable = await verifyArticleClaims({ ...article(), sourceEvidence: summaryOnly }, {
    now,
    provider: async () => providerResponse(),
  });
  assert.equal(unavailable.status, "failed");
  assert.ok(unavailable.failures.some((failure) => /full source content/i.test(failure)));

  const absent = await verifyArticleClaims(article(), {
    now,
    provider: async () => ({ conflicts: false, claims: [] }),
  });
  assert.equal(absent.status, "failed");
  assert.ok(absent.failures.some((failure) => /omitted/i.test(failure)));

  const fabricatedSourceQuote = await verifyArticleClaims(article(), {
    now,
    provider: async () => providerResponse(claimText, sources.map((source) => ({
      sourceUrl: source.url,
      quote: "The Federal Reserve changed its policy.",
      stance: "supports",
    }))),
  });
  assert.equal(fabricatedSourceQuote.status, "failed");
  assert.ok(fabricatedSourceQuote.failures.some((failure) => /not an exact span/i.test(failure)));

  const unapprovedSources = sources.map((source) => ({
    ...source,
    url: source.url.replace(/https:\/\/[^/]+/, "https://publisher-unknown.example"),
  }));
  const unapproved = await verifyArticleClaims({ ...article(), sourceEvidence: unapprovedSources }, {
    now,
    provider: async () => providerResponse(claimText, unapprovedSources.map((source) => ({
      sourceUrl: source.url,
      quote: claimText,
      stance: "supports",
    }))),
  });
  assert.equal(unapproved.status, "failed");
  assert.ok(unapproved.failures.some((failure) => /not approved/i.test(failure)));
});

test("provider failures are retryable only within the configured bounded attempts", () => {
  const first = claimVerificationRetry({ attempt: 0, now, error: new Error("timeout") });
  assert.equal(first.status, "error");
  assert.equal(first.attempts, 1);
  assert.equal(first.nextRetryAt.toISOString(), "2026-11-04T12:05:00.000Z");

  const final = claimVerificationRetry({ attempt: 2, now, error: new Error("provider unavailable") });
  assert.equal(final.status, "failed");
  assert.equal(final.attempts, 3);
  assert.equal(final.nextRetryAt, null);
});

test("verifier provider errors fail closed and fabricated claim coverage cannot be persisted", async () => {
  await assert.rejects(
    verifyArticleClaims(article(), {
      now,
      provider: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        const error = new Error("provider request timed out");
        error.code = "ETIMEDOUT";
        throw error;
      },
    }),
    /timed out/
  );
  const invalidPersisted = {
    ...article(),
    claimVerification: {
      status: "passed",
      claims: [{ text: claimText, status: "supported", evidence: [] }],
      failures: [],
    },
  };
  const validation = validatePersistedClaimVerification(invalidPersisted, now);
  assert.equal(validation.allowed, false);
  assert.ok(validation.failures.some((failure) => /two independent/i.test(failure)));
});
