export const isLegacyNewsImporterEnabled = (value) => value !== "false";

const NEWS_REFRESH_INTERVAL_MS = 90 * 60 * 1000;
const AI_NEWS_AUTOMATION_CHECK_INTERVAL_MS = 60 * 1000;
const scheduledCategories = ["general", "world", "business", "technology", "sports", "crypto", "stock"];

export const registerNewsSchedulers = ({
  importerEnabled = isLegacyNewsImporterEnabled(process.env.NEWS_IMPORTER_ENABLED),
  refreshAllNews,
  runScheduledNewsAutomation,
  schedule = setInterval,
  log = console.log,
  onError = console.error,
}) => {
  let scheduledCategoryIndex = 0;
  const runScheduledNewsRefresh = () => {
    const category = scheduledCategories[scheduledCategoryIndex % scheduledCategories.length];
    scheduledCategoryIndex += 1;
    log(`📰 Checking scheduled ${category} news update...`);
    refreshAllNews(category).catch((error) => onError("Scheduled news refresh failed:", error.message));
  };
  const runScheduledAiNewsAutomation = () => {
    runScheduledNewsAutomation().catch((error) => onError("Scheduled AI news processing failed:", error.name || "Error"));
  };

  if (importerEnabled) {
    runScheduledNewsRefresh();
    schedule(runScheduledNewsRefresh, NEWS_REFRESH_INTERVAL_MS);
  }
  runScheduledAiNewsAutomation();
  schedule(runScheduledAiNewsAutomation, AI_NEWS_AUTOMATION_CHECK_INTERVAL_MS);
};
