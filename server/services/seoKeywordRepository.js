import SeoKeyword from "../models/SeoKeyword.js";
import { initialSeoKeywords, normalizeKeyword } from "../data/seoKeywords.js";

export const getMergedSeoKeywords = async () => {
  const overrides = await SeoKeyword.find().lean();
  const byKey = new Map(overrides.map((item) => [item.key, item]));
  const baseKeys = new Set(initialSeoKeywords.map((item) => normalizeKeyword(item.keyword)));
  const merged = initialSeoKeywords.flatMap((item) => {
    const key = normalizeKeyword(item.keyword);
    const override = byKey.get(key);
    if (override?.deleted) return [];
    return [{ ...item, ...(override || {}), key }];
  });
  for (const item of overrides) {
    if (!baseKeys.has(item.key) && !item.deleted) merged.push(item);
  }
  return merged;
};
