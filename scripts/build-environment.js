const productionApiHosts = new Set(["newsstore24-1.onrender.com"]);
const productionSiteHosts = new Set(["newsstore24.com", "www.newsstore24.com"]);

const readHttpsUrl = (value, name) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute HTTPS URL.`);
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error(`${name} must be an absolute HTTPS URL without embedded credentials.`);
  }
  return url;
};

export const validateBuildEnvironment = (environment = process.env) => {
  const target = environment.VITE_BUILD_TARGET;
  if (!["staging", "production"].includes(target)) {
    throw new Error("Set VITE_BUILD_TARGET explicitly to 'staging' or 'production' before building.");
  }

  const apiUrl = readHttpsUrl(environment.VITE_API_URL, "VITE_API_URL");
  if (!apiUrl.pathname.replace(/\/+$/, "").endsWith("/api") || apiUrl.search || apiUrl.hash) {
    throw new Error("VITE_API_URL must point to an API base path ending in /api.");
  }

  const siteUrl = readHttpsUrl(environment.VITE_SITE_URL, "VITE_SITE_URL");
  if (siteUrl.pathname !== "/" || siteUrl.search || siteUrl.hash) {
    throw new Error("VITE_SITE_URL must be an origin without a path, query, or fragment.");
  }

  if (target === "staging"
    && (productionApiHosts.has(apiUrl.hostname.toLowerCase())
      || productionSiteHosts.has(siteUrl.hostname.toLowerCase()))) {
    throw new Error("A staging build cannot use the known production API or production site URL.");
  }

  return { target, apiUrl: apiUrl.toString().replace(/\/$/, ""), siteUrl: siteUrl.origin };
};

export const getTargetSiteArticlePaths = (sitemap, siteUrl) => {
  const locations = [...String(sitemap).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  if (locations.some((location) => new URL(location).origin !== siteUrl)) {
    throw new Error("Article sitemap contains URLs outside VITE_SITE_URL; refusing to prerender non-target-site data.");
  }
  return locations
    .map((location) => new URL(location))
    .filter((url) => url.pathname.startsWith("/article/"))
    .map((url) => url.pathname)
    .filter((pathname, index, paths) => paths.indexOf(pathname) === index);
};
