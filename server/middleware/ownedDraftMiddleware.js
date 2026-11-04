import mongoose from "mongoose";
import News from "../models/News.js";
import { canAccessOwnedDraft, hasRole } from "../auth/roles.js";

export const requireOwnedDraft = async (req, res, next) => {
  if (!hasRole(req.user?.role, "contributor")) return next();
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ success: false, message: "Draft not found." });
  }

  try {
    const draft = await News.findById(req.params.id).select("createdBy publishStatus");
    if (!draft || !canAccessOwnedDraft({
      role: req.user.role,
      ownerId: draft.createdBy,
      actorId: req.user._id,
      status: draft.publishStatus,
    })) {
      return res.status(404).json({ success: false, message: "Draft not found." });
    }
    next();
  } catch (error) {
    next(error);
  }
};
