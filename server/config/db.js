import mongoose from "mongoose";

export const validateDatabaseEnvironment = (environment = process.env) => {
  const uri = environment.MONGO_URI;
  const deployment = environment.NEWS_ENVIRONMENT || "production";
  const expectedHost = environment.MONGO_EXPECTED_HOST?.trim().toLowerCase();
  const expectedDatabase = environment.MONGO_EXPECTED_DATABASE?.trim();
  const clusterId = environment.MONGO_CLUSTER_ID?.trim();
  const stagingClusterId = environment.MONGO_STAGING_CLUSTER_ID?.trim();
  const productionHost = environment.MONGO_PRODUCTION_HOST?.trim().toLowerCase();
  const productionClusterId = environment.MONGO_PRODUCTION_CLUSTER_ID?.trim();

  if (!["staging", "production"].includes(deployment)) {
    throw new Error("NEWS_ENVIRONMENT must explicitly be 'staging' or 'production' before connecting to MongoDB.");
  }
  if (!uri) throw new Error("MONGO_URI must be configured before connecting to MongoDB.");

  let databaseUrl;
  try {
    databaseUrl = new URL(uri);
  } catch {
    throw new Error("MONGO_URI must identify the explicitly configured MongoDB endpoint.");
  }
  if (!["mongodb:", "mongodb+srv:"].includes(databaseUrl.protocol)) {
    throw new Error("MONGO_URI must use MongoDB.");
  }
  if (deployment === "production") {
    const hasExplicitIdentity = expectedHost || expectedDatabase || clusterId || productionHost || productionClusterId;
    if (!hasExplicitIdentity) return uri;
    if (!expectedHost || !expectedDatabase || !clusterId || !productionHost || !productionClusterId) {
      throw new Error("Production MongoDB identity configuration is incomplete.");
    }
    const productionDatabase = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, "").split("/")[0] || "");
    if (databaseUrl.host.toLowerCase() !== expectedHost || productionHost !== expectedHost
      || productionDatabase !== expectedDatabase || clusterId !== productionClusterId) {
      throw new Error("Production MongoDB target does not match the explicit production cluster identity.");
    }
    return uri;
  }
  if (deployment !== "staging") {
    throw new Error("NEWS_ENVIRONMENT must be 'staging' or 'production' before connecting to MongoDB.");
  }
  if (!expectedHost || !expectedDatabase || !clusterId || !stagingClusterId || !productionHost || !productionClusterId) {
    throw new Error("Staging MongoDB safety configuration is incomplete. Set the expected endpoint, database, and staging/production cluster identities from the trusted infrastructure inventory.");
  }
  const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, "").split("/")[0] || "");
  if (databaseUrl.host.toLowerCase() !== expectedHost || databaseName !== expectedDatabase) {
    throw new Error("MONGO_URI endpoint or database does not match the explicitly configured MongoDB target.");
  }
  if (deployment === "staging"
    && (expectedHost === productionHost || clusterId !== stagingClusterId || stagingClusterId === productionClusterId)) {
    throw new Error("Staging MongoDB target must use a distinct, independently provisioned cluster and endpoint from production.");
  }
  return uri;
};

export const connectToConfiguredDatabase = ({
  environment = process.env,
  connect = (uri) => mongoose.connect(uri),
} = {}) => connect(validateDatabaseEnvironment(environment));

const connectDB = async () => {
  try {
    const conn = await connectToConfiguredDatabase();

    console.log(`✅ MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.log("❌ MongoDB Error:", error.message);
    process.exit(1);
  }
};

export default connectDB;