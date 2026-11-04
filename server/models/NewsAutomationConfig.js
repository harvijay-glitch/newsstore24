import mongoose from "mongoose";

const newsAutomationConfigSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "ai-news-automation" },
    enabled: { type: Boolean, default: false },
    mode: { type: String, enum: ["manual", "automatic"], default: "manual" },
    frequencyMinutes: { type: Number, min: 15, max: 10080, default: 60 },
    allowedCategories: { type: [String], default: [] },
    minimumQualityScore: { type: Number, min: 0, max: 100, default: 85 },
    requireSourceVerification: { type: Boolean, default: true },
    requireSeoMetadata: { type: Boolean, default: true },
    requireArticleCompleteness: { type: Boolean, default: true },
    nextRunAt: { type: Date, default: null },
    leaseUntil: { type: Date, default: null },
    lastRunAt: { type: Date, default: null },
    lastRunStatus: { type: String, enum: ["never", "completed", "failed"], default: "never" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export default mongoose.model("NewsAutomationConfig", newsAutomationConfigSchema);
