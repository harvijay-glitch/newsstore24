import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import mongoose from "mongoose";
import User from "../models/User.js";
import { connectToConfiguredDatabase } from "../config/db.js";

dotenv.config();

const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const password = String(process.env.ADMIN_PASSWORD || "");
const name = String(process.env.ADMIN_NAME || "INKL Administrator").trim();

if (!email || !password) {
  console.error("Set ADMIN_EMAIL and ADMIN_PASSWORD before creating an admin.");
  process.exit(1);
}

if (password.length < 12) {
  console.error("ADMIN_PASSWORD must contain at least 12 characters.");
  process.exit(1);
}

try {
  await connectToConfiguredDatabase();
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.findOneAndUpdate(
    { email },
    { $set: { name, passwordHash }, $setOnInsert: { role: "administrator", isActive: true } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  console.log(`Administrator account is ready for ${user.email}.`);
} catch (error) {
  console.error("Admin creation failed:", error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
