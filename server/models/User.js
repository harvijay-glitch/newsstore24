import mongoose from "mongoose";
import { ROLES } from "../auth/roles.js";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ["admin", ...ROLES], default: "contributor", index: true },
    isActive: { type: Boolean, default: true, index: true },
    roleMigrationFrom: { type: String, select: false },
  },
  { timestamps: true }
);

export default mongoose.model("User", userSchema);
