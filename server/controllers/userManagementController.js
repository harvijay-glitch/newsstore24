import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";
import RbacGuard from "../models/RbacGuard.js";
import User from "../models/User.js";
import { isLastActiveSuperAdmin, normalizeRole, ROLE_LABELS, ROLES } from "../auth/roles.js";

const isValidObjectId = (id) => mongoose.isValidObjectId(id);
const actorId = (req) => req.user._id;

const audit = (session, req, action, targetId, targetType, before, after) =>
  AuditLog.create([{
    actorId: actorId(req),
    action,
    targetId,
    targetType,
    before,
    after,
  }], { session });

const serializeUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: normalizeRole(user.role),
  roleLabel: ROLE_LABELS[normalizeRole(user.role)],
  isActive: user.isActive !== false,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const transactionUnavailable = (error) =>
  error?.code === 20
  || /Transaction numbers are only allowed|does not support transactions/i.test(error?.message || "");

const sendMutationError = (res, error, message) => {
  if (transactionUnavailable(error)) {
    return res.status(503).json({
      success: false,
      message: "This operation requires MongoDB transactions. Use a replica set or transaction-capable MongoDB deployment.",
    });
  }
  console.error(`${message}:`, error.message);
  return res.status(500).json({ success: false, message });
};

const lockSuperAdminCount = (session) =>
  RbacGuard.findOneAndUpdate(
    { _id: "active-super-admins" },
    { $inc: { version: 1 } },
    { upsert: true, new: true, session }
  );

export const listUsers = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const role = String(req.query.role || "");
    const active = String(req.query.active || "");
    const filters = {};

    if (role) {
      if (!ROLES.includes(role)) return res.status(400).json({ success: false, message: "Role filter is invalid." });
      filters.role = role === "administrator" ? { $in: ["admin", "administrator"] } : role;
    }
    if (active === "true") filters.isActive = { $ne: false };
    if (active === "false") filters.isActive = false;

    const [users, total] = await Promise.all([
      User.find(filters).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(filters),
    ]);

    res.json({
      success: true,
      users: users.map(serializeUser),
      total,
      page,
      pages: Math.ceil(total / limit) || 1,
    });
  } catch (error) {
    console.error("User list failed:", error.message);
    res.status(500).json({ success: false, message: "Users could not be loaded." });
  }
};

export const getUser = async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: "User not found." });
  try {
    const user = await User.findById(req.params.id).lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    res.json({ success: true, user: serializeUser(user) });
  } catch (error) {
    console.error("User fetch failed:", error.message);
    res.status(500).json({ success: false, message: "User could not be loaded." });
  }
};

export const createUser = async (req, res) => {
  const body = req.body || {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const role = typeof body.role === "string" ? body.role : "contributor";
  if (!name || name.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, message: "A valid name and email are required." });
  }
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ success: false, message: "Password must be at least 12 characters and no more than 72 UTF-8 bytes." });
  }
  if (!ROLES.includes(role)) return res.status(400).json({ success: false, message: "Role is invalid." });

  const session = await mongoose.startSession();
  let created;
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    await session.withTransaction(async () => {
      const [user] = await User.create([{
        name,
        email,
        passwordHash,
        role,
        isActive: true,
      }], { session });
      created = user;
      await audit(session, req, "user.create", user._id, "user", null, {
        email: user.email,
        role,
        isActive: true,
      });
    });
    res.status(201).json({ success: true, user: serializeUser(created) });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ success: false, message: "A user with this email already exists." });
    sendMutationError(res, error, "User creation failed");
  } finally {
    await session.endSession();
  }
};

export const updateUserRole = async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: "User not found." });
  const nextRole = String(req.body?.role || "");
  if (!ROLES.includes(nextRole)) return res.status(400).json({ success: false, message: "Role is invalid." });
  if (String(req.params.id) === String(actorId(req))) {
    return res.status(400).json({ success: false, message: "You cannot change your own role." });
  }

  const session = await mongoose.startSession();
  let updated;
  let conflict;
  try {
    await session.withTransaction(async () => {
      await lockSuperAdminCount(session);
      const user = await User.findById(req.params.id).session(session);
      if (!user) return;

      const currentRole = normalizeRole(user.role);
      if (currentRole === nextRole) {
        updated = user;
        return;
      }

      const activeSuperAdminCount = await User.countDocuments({
        role: "super_admin",
        isActive: { $ne: false },
      }).session(session);
      if (isLastActiveSuperAdmin({
        role: user.role,
        isActive: user.isActive,
        nextRole,
        nextIsActive: user.isActive,
        activeSuperAdminCount,
      })) {
        conflict = "The last active Super Admin cannot be demoted.";
        return;
      }

      await User.updateOne(
        { _id: user._id },
        { $set: { role: nextRole }, $unset: { roleMigrationFrom: 1 } },
        { session }
      );
      await audit(session, req, "user.role.update", user._id, "user",
        { role: currentRole },
        { role: nextRole });
      user.role = nextRole;
      updated = user;
    });

    if (conflict) return res.status(409).json({ success: false, message: conflict });
    if (!updated) return res.status(404).json({ success: false, message: "User not found." });
    res.json({ success: true, user: serializeUser(updated) });
  } catch (error) {
    sendMutationError(res, error, "User role update failed");
  } finally {
    await session.endSession();
  }
};

export const updateUserActive = async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: "User not found." });
  const nextIsActive = req.body?.isActive;
  if (typeof nextIsActive !== "boolean") {
    return res.status(400).json({ success: false, message: "isActive must be a boolean." });
  }
  if (nextIsActive === false && String(req.params.id) === String(actorId(req))) {
    return res.status(400).json({ success: false, message: "You cannot deactivate your own account." });
  }

  const session = await mongoose.startSession();
  let updated;
  let conflict;
  try {
    await session.withTransaction(async () => {
      await lockSuperAdminCount(session);
      const user = await User.findById(req.params.id).session(session);
      if (!user) return;

      const currentIsActive = user.isActive !== false;
      if (currentIsActive !== nextIsActive) {
        const activeSuperAdminCount = await User.countDocuments({
          role: "super_admin",
          isActive: { $ne: false },
        }).session(session);
        if (isLastActiveSuperAdmin({
          role: user.role,
          isActive: user.isActive,
          nextRole: normalizeRole(user.role),
          nextIsActive,
          activeSuperAdminCount,
        })) {
          conflict = "The last active Super Admin cannot be deactivated.";
          return;
        }

        await User.updateOne(
          { _id: user._id },
          { $set: { isActive: nextIsActive } },
          { session }
        );
        await audit(session, req, nextIsActive ? "user.activate" : "user.deactivate",
          user._id, "user",
          { isActive: currentIsActive },
          { isActive: nextIsActive });
        user.isActive = nextIsActive;
      }
      updated = user;
    });

    if (conflict) return res.status(409).json({ success: false, message: conflict });
    if (!updated) return res.status(404).json({ success: false, message: "User not found." });
    res.json({ success: true, user: serializeUser(updated) });
  } catch (error) {
    sendMutationError(res, error, "User activation update failed");
  } finally {
    await session.endSession();
  }
};

export const getUserAudit = async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: "User not found." });
  try {
    const logs = await AuditLog.find({ targetId: req.params.id, targetType: "user" })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("actorId", "name email")
      .lean();
    res.json({
      success: true,
      events: logs.map(({ _id, action, actorId: actor, before, after, createdAt }) => ({
        id: _id,
        action,
        actor: actor ? { name: actor.name, email: actor.email } : null,
        before,
        after,
        createdAt,
      })),
    });
  } catch (error) {
    console.error("User audit fetch failed:", error.message);
    res.status(500).json({ success: false, message: "Audit history could not be loaded." });
  }
};

export const listAuditEvents = async (req, res) => {
  try {
    const events = await AuditLog.find()
      .sort({ createdAt: -1 })
      .limit(100)
      .populate("actorId", "name email")
      .lean();
    res.json({
      success: true,
      events: events.map(({ _id, action, actorId: actor, targetId, targetType, before, after, createdAt }) => ({
        id: _id,
        action,
        actor: actor ? { name: actor.name, email: actor.email } : null,
        targetId,
        targetType,
        before,
        after,
        createdAt,
      })),
    });
  } catch (error) {
    console.error("Audit log fetch failed:", error.message);
    res.status(500).json({ success: false, message: "Audit log could not be loaded." });
  }
};
