import { normalizeKeyword } from "../data/seoKeywords.js";

const slugify = (value) =>
  normalizeKeyword(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const articleKeywordMatches = (article, keyword) => {
  const target = normalizeKeyword(keyword);
  const explicit = [
    article.primaryKeyword,
    ...(article.secondaryKeywords || []),
    ...(article.keywords || []),
  ].map(normalizeKeyword);
  return explicit.includes(target) || normalizeKeyword(article.title).includes(target);
};

const hasInternalArticleLink = (content) =>
  /href\s*=\s*["'][^"']*(?:\/article\/|newsstore24\.com\/article\/)/i.test(content || "");

export const buildSeoOverview = ({ keywords, articles, generatedAt = new Date() }) => {
  const titleCounts = new Map();
  for (const article of articles) {
    const title = normalizeKeyword(article.title);
    if (title) titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
  }

  const keywordRows = keywords.map((keyword) => {
    const assignedArticles = articles.filter((article) => articleKeywordMatches(article, keyword.keyword));
    const primaryArticles = articles.filter(
      (article) => normalizeKeyword(article.primaryKeyword) === normalizeKeyword(keyword.keyword)
    );
    return {
      ...keyword,
      assignedArticles: assignedArticles.map(({ _id, title, url, primaryKeyword }) => ({ _id, title, url, primaryKeyword })),
      primaryArticles: primaryArticles.map(({ _id, title, url }) => ({ _id, title, url })),
      contentStatus: primaryArticles.length
        ? "Targeted"
        : assignedArticles.length
          ? "Covered"
          : "Uncovered",
      cannibalization: primaryArticles.length > 1,
    };
  });

  const recommendations = keywordRows
    .filter((keyword) => keyword.contentStatus === "Uncovered")
    .map((keyword) => {
      const related = keywordRows
        .filter((item) => item.category === keyword.category && item.keyword !== keyword.keyword)
        .slice(0, 3)
        .map((item) => item.keyword);
      const internalLinks = articles
        .filter((article) => normalizeKeyword(article.category) === normalizeKeyword(keyword.category))
        .slice(0, 3)
        .map(({ title, url, slug }) => ({ title, url, slug }));
      return {
        headline: `${keyword.keyword.replace(/\b\w/g, (letter) => letter.toUpperCase())}: latest updates and context`,
        primaryKeyword: keyword.keyword,
        secondaryKeywords: related,
        volume: keyword.volume,
        difficulty: keyword.difficulty,
        cpc: keyword.cpc,
        reason: "No published article currently maps to this keyword. Volume, KD and CPC are supplied initial research estimates, not live Google metrics or proof of current news interest.",
        angle: keyword.angle,
        category: keyword.category,
        slug: slugify(keyword.keyword),
        internalLinks,
        priority: keyword.priority,
        generatedAt,
        liveNewsDiscoveryAvailable: false,
      };
    });

  const seoSuggestions = articles.map((article) => {
    const suggestions = [];
    if (!String(article.seoTitle || "").trim()) suggestions.push("Add a search-focused SEO title.");
    if (!String(article.metaDescription || "").trim()) suggestions.push("Add a concise, accurate meta description.");
    if (!String(article.primaryKeyword || "").trim()) suggestions.push("Assign one primary target keyword.");
    if (!hasInternalArticleLink(article.content)) suggestions.push("Review whether a relevant internal article link would help readers.");
    const title = normalizeKeyword(article.title);
    const duplicateTitle = (titleCounts.get(title) || 0) > 1;
    if (duplicateTitle) suggestions.push("Review this duplicate article title and distinguish its coverage.");
    if (String(article.title || "").trim().length < 30) {
      suggestions.push("Title is short; review whether it clearly explains the story without adding unsupported claims.");
    }
    const lastContentUpdate = article.updatedAt || article.publishedAt;
    if (lastContentUpdate && generatedAt.getTime() - new Date(lastContentUpdate).getTime() > 90 * 24 * 60 * 60 * 1000) {
      suggestions.push("Published over 90 days ago; review whether the story still needs a factual update.");
    }
    return {
      id: article._id,
      title: article.title,
      url: article.url,
      category: article.category,
      primaryKeyword: article.primaryKeyword || "",
      keywordTargetReason: article.keywordTargetReason || "",
      seoTitle: article.seoTitle || "",
      metaDescription: article.metaDescription || "",
      publishedAt: article.publishedAt,
      updatedAt: article.updatedAt,
      imageAltStatus: article.image ? "Article page derives image alt text from its title." : "No article image is set.",
      structuredDataStatus: "NewsArticle structured data is emitted by the existing article SEO component.",
      suggestions,
    };
  });

  return {
    keywords: keywordRows,
    recommendations,
    seoSuggestions,
    summary: {
      keywordCount: keywordRows.length,
      uncoveredCount: keywordRows.filter((item) => item.contentStatus === "Uncovered").length,
      coveredCount: keywordRows.filter((item) => item.contentStatus === "Covered").length,
      targetedCount: keywordRows.filter((item) => item.contentStatus === "Targeted").length,
      cannibalizationCount: keywordRows.filter((item) => item.cannibalization).length,
      articleCount: articles.length,
    },
    generatedAt,
    liveNewsDiscoveryAvailable: false,
  };
};
