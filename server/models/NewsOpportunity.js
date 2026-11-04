import mongoose from "mongoose";

const newsOpportunitySchema = new mongoose.Schema(
  {
    storyKey: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 500 },
    publisher: { type: String, required: true, trim: true, maxlength: 120 },
    sourceUrl: { type: String, required: true, trim: true, maxlength: 2048 },
    sourceSummary: { type: String, default: "", maxlength: 2500 },
    feedId: { type: String, required: true, index: true },
    publishedAt: { type: Date, required: true, index: true },
    fetchedAt: { type: Date, required: true },
    category: { type: String, required: true, trim: true, index: true },
    matchedKeywords: { type: [mongoose.Schema.Types.Mixed], default: [] },
    primaryKeyword: { type: String, default: "", trim: true },
    secondaryKeywords: { type: [String], default: [] },
    relevanceScore: { type: Number, min: 0, max: 100, required: true },
    opportunityScore: { type: Number, min: 0, max: 100, required: true },
    opportunityLevel: { type: String, enum: ["High opportunity", "Medium opportunity", "Low opportunity"], required: true },
    editorialReason: { type: String, required: true, maxlength: 1000 },
    matchingArticles: { type: [{ id: String, title: String, url: String, updatedAt: Date }], default: [] },
    suggestedAction: { type: String, enum: ["consider_new_coverage", "review_existing_article"], required: true },
    editorialNote: { type: String, default: "", maxlength: 500 },
    status: { type: String, enum: ["new", "reviewed", "researching", "planned", "dismissed"], default: "new", index: true },
    articleGenerationStatus: { type: String, enum: ["not_started", "processing", "generated", "failed"], default: "not_started" },
    generatedArticleIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "News" }],
    sourceRetrievalStatus: { type: String, enum: ["pending", "available", "blocked", "unavailable", "stale", "insufficient", "rate_limited"], default: "pending" },
    sourceRetrievalAttempts: { type: Number, min: 0, max: 3, default: 0 },
    sourceRetryAt: { type: Date, default: null },
  },
  { timestamps: true }
);

newsOpportunitySchema.index({ publishedAt: -1, status: 1 });
newsOpportunitySchema.index({ primaryKeyword: 1, publishedAt: -1 });

export default mongoose.model("NewsOpportunity", newsOpportunitySchema);
