import mongoose from "mongoose";
import EditorialPlan from "../models/EditorialPlan.js";
import NewsOpportunity from "../models/NewsOpportunity.js";
import { getMergedSeoKeywords } from "../services/seoKeywordRepository.js";
import {
  getLiveNewsFeedStatuses,
  groupDuplicateOpportunities,
  isAllowedOpportunitySource,
  refreshLiveNewsOpportunities,
} from "../services/liveNewsFeeds.js";
import { normalizeKeyword } from "../data/seoKeywords.js";

const allowedStatuses = new Set(["new", "reviewed", "researching", "planned", "dismissed"]);

const serializeOpportunity = (item) => ({
  ...item,
  sourceUrl: isAllowedOpportunitySource(item.sourceUrl) ? item.sourceUrl : "",
});

const getOpportunityCluster = async (ids) => {
  const records = await NewsOpportunity.find({ _id: { $in: ids } }).lean();
  if (records.length !== ids.length) return null;
  const cluster = groupDuplicateOpportunities(records);
  if (cluster.length !== 1 || cluster[0].ids.length !== ids.length) return null;
  return records;
};

export const listLiveNewsOpportunities = async (req, res) => {
  try {
    const filters = {};
    filters.publishedAt = { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) };
    if (req.query.status && req.query.status !== "all") filters.status = String(req.query.status);
    else if (!req.query.status || req.query.status === "all_except_dismissed") filters.status = { $ne: "dismissed" };
    if (req.query.category && req.query.category !== "all") filters.category = String(req.query.category);
    if (req.query.source && req.query.source !== "all") filters.publisher = String(req.query.source);
    if (req.query.keyword && req.query.keyword !== "all") {
      filters.$or = [
        { primaryKeyword: String(req.query.keyword) },
        { secondaryKeywords: String(req.query.keyword) },
        { "matchedKeywords.keyword": String(req.query.keyword) },
      ];
    }
    if (req.query.after) {
      const after = new Date(String(req.query.after));
      if (Number.isNaN(after.getTime())) return res.status(400).json({ success: false, message: "Date filter is invalid." });
      filters.publishedAt = { $gte: after };
    }
    const raw = await NewsOpportunity.find(filters)
      .sort({ publishedAt: -1 })
      .limit(500)
      .lean();
    const grouped = groupDuplicateOpportunities(raw)
      .filter((item) => item.status !== "dismissed" || req.query.status === "dismissed" || req.query.status === "all")
      .sort((first, second) => req.query.sort === "relevance"
        ? second.opportunityScore - first.opportunityScore
        : new Date(second.publishedAt) - new Date(first.publishedAt))
      .slice(0, 200);
    const feedStatuses = getLiveNewsFeedStatuses();
    const lastFetchedAt = [...raw.map((item) => item.fetchedAt), ...feedStatuses.map((feed) => feed.lastFetchedAt)]
      .filter(Boolean)
      .map((item) => new Date(item))
      .reduce((latest, fetchedAt) => fetchedAt && (!latest || fetchedAt > latest) ? fetchedAt : latest, null);
    res.json({
      success: true,
      opportunities: grouped.map(serializeOpportunity),
      feedStatuses,
      lastFetchedAt,
      unavailable: raw.length === 0 && feedStatuses.every((feed) => feed.state === "unavailable"),
    });
  } catch (error) {
    console.error("Live news opportunities load failed:", error.message);
    res.status(500).json({ success: false, message: "Live news opportunities could not be loaded." });
  }
};

export const refreshLiveNews = async (req, res) => {
  try {
    const result = await refreshLiveNewsOpportunities();
    res.json({ success: true, ...result });
  } catch (error) {
    console.error("Live news refresh failed:", error.message);
    res.status(503).json({
      success: false,
      message: "Live news could not be refreshed. Existing cached opportunities are unchanged.",
      feedStatuses: getLiveNewsFeedStatuses(),
    });
  }
};

export const updateLiveNewsStatus = async (req, res) => {
  const status = String(req.body?.status || "");
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids)] : [req.params.id];
  if (!allowedStatuses.has(status) || !ids.length || ids.length > 10
    || ids.some((id) => !mongoose.isValidObjectId(id))) {
    return res.status(400).json({ success: false, message: "Opportunity status update is invalid." });
  }
  const primaryKeyword = typeof req.body?.primaryKeyword === "string" ? req.body.primaryKeyword.trim() : undefined;
  const secondaryKeywords = Array.isArray(req.body?.secondaryKeywords)
    ? [...new Set(req.body.secondaryKeywords.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))]
    : undefined;
  const editorialNote = typeof req.body?.editorialNote === "string" ? req.body.editorialNote.trim() : undefined;
  if ((primaryKeyword !== undefined && primaryKeyword.length > 120)
    || (secondaryKeywords && secondaryKeywords.some((item) => item.length > 120))
    || (editorialNote !== undefined && editorialNote.length > 500)
    || (primaryKeyword && secondaryKeywords?.some((item) => normalizeKeyword(item) === normalizeKeyword(primaryKeyword)))) {
    return res.status(400).json({ success: false, message: "Opportunity keyword assignment is invalid." });
  }
  try {
    const records = await getOpportunityCluster(ids);
    if (!records) return res.status(400).json({ success: false, message: "Opportunity ids must identify one complete duplicate-story group." });
    const fields = { status };
    if (editorialNote !== undefined) fields.editorialNote = editorialNote;
    if (primaryKeyword !== undefined || secondaryKeywords !== undefined) {
      const opportunities = records;
      const allMatches = opportunities.flatMap((item) => item.matchedKeywords.map((match) => normalizeKeyword(match.keyword)));
      const selectedPrimary = normalizeKeyword(primaryKeyword || "");
      if (selectedPrimary && !allMatches.includes(selectedPrimary)) {
        return res.status(400).json({ success: false, message: "Primary keyword must match one of this story's discovered keywords." });
      }
      if (secondaryKeywords?.some((keyword) => !allMatches.includes(normalizeKeyword(keyword)))) {
        return res.status(400).json({ success: false, message: "Secondary keywords must match this story's discovered keywords." });
      }
      if (primaryKeyword !== undefined) fields.primaryKeyword = primaryKeyword;
      if (secondaryKeywords !== undefined) fields.secondaryKeywords = secondaryKeywords;
    }
    const result = await NewsOpportunity.updateMany({ _id: { $in: ids } }, { $set: fields });
    if (!result.matchedCount) return res.status(404).json({ success: false, message: "Opportunity not found." });
    res.json({ success: true, updated: result.modifiedCount });
  } catch (error) {
    console.error("Live opportunity status update failed:", error.message);
    res.status(500).json({ success: false, message: "Opportunity status could not be updated." });
  }
};

export const addLiveOpportunityToCalendar = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: "Opportunity not found." });
  const plannedFor = req.body?.plannedFor ? new Date(req.body.plannedFor) : new Date();
  const assignedTo = typeof req.body?.assignedTo === "string" ? req.body.assignedTo.trim() : "";
  const requestedPrimary = typeof req.body?.primaryKeyword === "string" ? req.body.primaryKeyword.trim() : "";
  const requestedSecondary = Array.isArray(req.body?.secondaryKeywords)
    ? [...new Set(req.body.secondaryKeywords.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))]
    : [];
  const opportunityIds = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids)] : [req.params.id];
  if (Number.isNaN(plannedFor.getTime()) || assignedTo.length > 120
    || requestedSecondary.some((item) => item.length > 120)
    || !opportunityIds.length || opportunityIds.length > 10
    || opportunityIds.some((id) => !mongoose.isValidObjectId(id))
    || !opportunityIds.includes(req.params.id)) {
    return res.status(400).json({ success: false, message: "Editorial calendar details are invalid." });
  }
  try {
    const opportunity = await NewsOpportunity.findById(req.params.id);
    if (!opportunity) return res.status(404).json({ success: false, message: "Opportunity not found." });
    const records = await getOpportunityCluster(opportunityIds);
    if (!records) return res.status(400).json({ success: false, message: "Opportunity ids must identify one complete duplicate-story group." });
    if (!isAllowedOpportunitySource(opportunity.sourceUrl)) {
      return res.status(400).json({ success: false, message: "This source URL is not on the approved news-source list." });
    }
    const primaryKeyword = requestedPrimary || opportunity.primaryKeyword;
    const matchedKeywords = opportunity.matchedKeywords.map((item) => normalizeKeyword(item.keyword));
    if (!primaryKeyword || !matchedKeywords.includes(normalizeKeyword(primaryKeyword))) {
      return res.status(400).json({ success: false, message: "Choose a primary keyword that matches the opportunity." });
    }
    if (requestedSecondary.some((item) => !matchedKeywords.includes(normalizeKeyword(item)))
      || requestedSecondary.some((item) => normalizeKeyword(item) === normalizeKeyword(primaryKeyword))) {
      return res.status(400).json({ success: false, message: "Secondary keywords must be other discovered matches." });
    }
    const duplicate = await EditorialPlan.findOne({
      primaryKeyword: new RegExp(`^${primaryKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
      status: { $ne: "published" },
    }).lean();
    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: `This keyword is already planned for “${duplicate.title}”. Review that plan before creating another.`,
      });
    }
    const keywordCatalog = await getMergedSeoKeywords();
    const matchingKeyword = keywordCatalog.find((item) => normalizeKeyword(item.keyword) === normalizeKeyword(primaryKeyword));
    const plan = await EditorialPlan.create({
      title: opportunity.title,
      primaryKeyword,
      secondaryKeywords: requestedSecondary,
      category: matchingKeyword?.category || opportunity.category,
      plannedFor,
      assignedTo,
      status: "planned",
    });
    await NewsOpportunity.updateMany({ _id: { $in: opportunityIds } }, { $set: { status: "planned" } });
    res.status(201).json({ success: true, plan });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ success: false, message: "This opportunity already exists in the editorial calendar." });
    console.error("Add live opportunity to calendar failed:", error.message);
    res.status(500).json({ success: false, message: "Opportunity could not be added to the editorial calendar." });
  }
};
