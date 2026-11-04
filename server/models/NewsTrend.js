import mongoose from "mongoose";

const newsTrendSchema = new mongoose.Schema(
  {
    trendKey: { type: String, required: true, unique: true, index: true },
    topic: { type: String, required: true, trim: true, maxlength: 300 },
    source: { type: String, required: true, default: "Google Trends US Daily Search Trends" },
    trendSourceUrl: { type: String, required: true },
    relatedSourceUrls: { type: [String], default: [] },
    supportingOpportunityIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "NewsOpportunity" }],
    targetKeywords: { type: [String], default: [] },
    approximateSearches: { type: Number, min: 0, default: 0 },
    freshnessScore: { type: Number, min: 0, max: 100, default: 0 },
    relevanceScore: { type: Number, min: 0, max: 100, default: 0 },
    coverageScore: { type: Number, min: 0, max: 100, default: 0 },
    topicScore: { type: Number, min: 0, max: 100, default: 0, index: true },
    discoveredAt: { type: Date, required: true, index: true },
    publishedAt: { type: Date, required: true, index: true },
    generationStatus: { type: String, enum: ["candidate", "drafted", "skipped", "failed"], default: "candidate", index: true },
    generatedArticleId: { type: mongoose.Schema.Types.ObjectId, ref: "News", default: null },
  },
  { timestamps: true }
);

newsTrendSchema.index({ publishedAt: -1, topicScore: -1 });

export default mongoose.model("NewsTrend", newsTrendSchema);
