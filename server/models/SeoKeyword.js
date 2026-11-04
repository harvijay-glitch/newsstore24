import mongoose from "mongoose";

const seoKeywordSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, lowercase: true, trim: true },
    keyword: { type: String, required: true, trim: true, maxlength: 120 },
    volume: { type: Number, required: true, min: 0 },
    difficulty: { type: Number, required: true, min: 0, max: 100 },
    cpc: { type: Number, default: null, min: 0 },
    priority: { type: String, enum: ["Test first", "Build authority", "Long-term"], required: true },
    category: { type: String, required: true, trim: true, maxlength: 60 },
    angle: { type: String, default: "", trim: true, maxlength: 1000 },
    deleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.model("SeoKeyword", seoKeywordSchema);
