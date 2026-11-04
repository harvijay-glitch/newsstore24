import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { hasRole } from "../auth/roles.js";

export const requireAuth = async (req, res, next) => {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : "";
  if (!token) return res.status(401).json({ success: false, message: "Authentication is required." });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ success: false, message: "Your session is invalid or has expired." });
  }

  try {
    const user = await User.findById(payload.sub).select("name email role isActive");
    if (!user || user.isActive === false) {
      return res.status(401).json({ success: false, message: "Your session is no longer active." });
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

export const requireAdmin = (req, res, next) => {
  if (!hasRole(req.user?.role, "super_admin", "administrator")) {
    return res.status(403).json({ success: false, message: "Administrator access is required." });
  }
  next();
};
