import mongoose from "mongoose";

const rbacGuardSchema = new mongoose.Schema({
  _id: { type: String, default: "active-super-admins" },
  version: { type: Number, default: 0 },
});

export default mongoose.model("RbacGuard", rbacGuardSchema);
