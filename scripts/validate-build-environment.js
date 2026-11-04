import { validateBuildEnvironment } from "./build-environment.js";

try {
  validateBuildEnvironment();
} catch (error) {
  console.error(`Build environment is unsafe: ${error.message}`);
  process.exitCode = 1;
}
