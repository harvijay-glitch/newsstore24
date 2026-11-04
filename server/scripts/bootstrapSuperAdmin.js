import dotenv from "dotenv";
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";
import RbacGuard from "../models/RbacGuard.js";
import User from "../models/User.js";
import { connectToConfiguredDatabase } from "../config/db.js";

dotenv.config();

const getArgument = (name) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? "" : String(process.argv[index + 1] || "").trim();
};

const email = getArgument("--email").toLowerCase();
const confirmation = getArgument("--confirm").toLowerCase();
if (!email || confirmation !== email) {
  console.error("Set server database configuration and pass --email <existing-admin-email> --confirm <same-email>.");
  process.exit(1);
}

try {
  await connectToConfiguredDatabase();
  const session = await mongoose.startSession();
  try {
    let result = "not changed";
    await session.withTransaction(async () => {
      await RbacGuard.findOneAndUpdate(
        { _id: "active-super-admins" },
        { $inc: { version: 1 } },
        { upsert: true, new: true, session }
      );
      const activeSuperAdmins = await User.countDocuments({
        role: "super_admin",
        isActive: { $ne: false },
      }).session(session);
      if (activeSuperAdmins > 0) throw new Error("An active Super Admin already exists; use user management instead.");

      const user = await User.findOne({
        email,
        role: { $in: ["admin", "administrator"] },
        isActive: { $ne: false },
      }).session(session);
      if (!user) throw new Error("The specified email must belong to an existing active Administrator account.");

      const beforeRole = user.role;
      await User.updateOne(
        { _id: user._id },
        { $set: { role: "super_admin" }, $unset: { roleMigrationFrom: 1 } },
        { session }
      );
      await AuditLog.create([{
        actorId: null,
        action: "user.super_admin.bootstrap",
        targetId: user._id,
        targetType: "user",
        before: { role: beforeRole },
        after: { role: "super_admin" },
      }], { session });
      result = "Super Admin bootstrap completed.";
    });
    console.log(result);
  } finally {
    await session.endSession();
  }
} catch (error) {
  console.error(`Super Admin bootstrap failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
