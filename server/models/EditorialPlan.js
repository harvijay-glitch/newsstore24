import mongoose from "mongoose";

const editorialPlanSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    primaryKeyword: { type: String, default: "", trim: true, maxlength: 120 },
    secondaryKeywords: { type: [String], default: [] },
    category: { type: String, default: "General", trim: true, maxlength: 60 },
    plannedFor: { type: Date, required: true },
    assignedTo: { type: String, default: "", trim: true, maxlength: 120 },
    status: {
      type: String,
      enum: ["planned", "researching", "drafted", "published", "updated"],
      default: "planned",
    },
  },
  { timestamps: true }
);

export default mongoose.model("EditorialPlan", editorialPlanSchema);
