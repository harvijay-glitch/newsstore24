import mongoose from "mongoose";

const newsAutomationLogSchema = new mongoose.Schema(
  {
    runId: { type: String, required: true, index: true },
    event: { type: String, required: true, index: true },
    status: { type: String, enum: ["started", "drafted", "published", "skipped", "failed", "completed"], required: true },
    message: { type: String, required: true, maxlength: 500 },
    articleId: { type: mongoose.Schema.Types.ObjectId, ref: "News", default: null },
    opportunityId: { type: mongoose.Schema.Types.ObjectId, ref: "NewsOpportunity", default: null },
    details: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

newsAutomationLogSchema.index({ createdAt: -1 });

export default mongoose.model("NewsAutomationLog", newsAutomationLogSchema);
