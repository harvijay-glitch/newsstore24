import dotenv from "dotenv";
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";
import User from "../models/User.js";
import {
  getRoleMigrationMode,
  getRoleMigrationSelector,
  getRoleMigrationUpdate,
} from "../auth/roleMigration.js";
import { connectToConfiguredDatabase } from "../config/db.js";

dotenv.config();

let mode;
try {
  mode = getRoleMigrationMode(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
try {
  await connectToConfiguredDatabase();
  const rollback = mode === "rollback" || mode === "rollback-dry-run";
  const eligibleUsers = await User.find(getRoleMigrationSelector(mode)).select("_id").lean();
  const operation = rollback ? "rollback" : "migration";
  console.log(`Accounts eligible for role ${operation}: ${eligibleUsers.length}.`);
  if (mode === "dry-run") {
    console.log("Dry run only. Re-run with --apply after reviewing a database backup.");
  } else if (mode === "rollback-dry-run") {
    console.log("Rollback dry run only. Re-run with --rollback --apply after reviewing the affected accounts.");
  } else {
    const session = await mongoose.startSession();
    let updatedCount = 0;
    try {
      await session.withTransaction(async () => {
        for (const user of eligibleUsers) {
          const result = await User.updateOne(
            { _id: user._id, ...getRoleMigrationSelector(mode) },
            getRoleMigrationUpdate(mode),
            { session }
          );
          if (!result.modifiedCount) continue;
          await AuditLog.create([{
            actorId: null,
            action: rollback ? "user.role.rollback" : "user.role.migrate",
            targetId: user._id,
            targetType: "user",
            before: { role: rollback ? "administrator" : "admin" },
            after: { role: rollback ? "admin" : "administrator" },
          }], { session });
          updatedCount += result.modifiedCount;
        }
      });
    } finally {
      await session.endSession();
    }
    console.log(`Role ${rollback ? "rollback" : "migration"} updated ${updatedCount} account(s).`);
  }
} catch (error) {
  console.error(`Role migration failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
