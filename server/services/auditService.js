import AuditLog from "../models/AuditLog.js";

export class AuditLogWriteError extends Error {
  constructor(cause) {
    super("Audit log could not be written.", { cause });
    this.name = "AuditLogWriteError";
  }
}

export const recordAuditEvent = async (req, action, targetId, targetType, before, after) => {
  try {
    return await AuditLog.create({
      actorId: req.user?._id || null,
      action,
      targetId: targetId || null,
      targetType,
      before: before || null,
      after: after || null,
    });
  } catch (error) {
    console.error("Audit log write failed:", error.message);
    throw new AuditLogWriteError(error);
  }
};
