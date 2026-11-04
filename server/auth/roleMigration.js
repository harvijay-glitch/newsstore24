export const getRoleMigrationMode = (args) => {
  const apply = args.includes("--apply");
  const rollback = args.includes("--rollback");
  if (rollback) return apply ? "rollback" : "rollback-dry-run";
  return apply ? "apply" : "dry-run";
};

export const getRoleMigrationSelector = (mode) =>
  mode === "rollback" || mode === "rollback-dry-run"
    ? { role: "administrator", roleMigrationFrom: "admin" }
    : { role: "admin" };

export const getRoleMigrationUpdate = (mode) =>
  mode === "rollback"
    ? { $set: { role: "admin" }, $unset: { roleMigrationFrom: 1 } }
    : { $set: { role: "administrator", roleMigrationFrom: "admin" } };
