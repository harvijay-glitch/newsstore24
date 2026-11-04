import { hasPermission, hasRole } from "../auth/roles.js";

export const requirePermission = (...permissions) => {
  const middleware = (req, res, next) => {
    if (!permissions.some((permission) => hasPermission(req.user?.role, permission))) {
      return res.status(403).json({ success: false, message: "You do not have permission to perform this action." });
    }
    next();
  };
  middleware.requiredPermissions = permissions;
  return middleware;
};

export const requireRole = (...roles) => (req, res, next) => {
  if (!hasRole(req.user?.role, ...roles)) {
    return res.status(403).json({ success: false, message: "Your account role cannot perform this action." });
  }
  next();
};
