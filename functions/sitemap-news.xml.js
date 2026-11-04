const PRODUCTION_API_HOST = "newsstore24-1.onrender.com";

const getSitemapUrl = (env = {}) => {
  const target = env.NEWS_BUILD_TARGET;
  if (!["staging", "production"].includes(target)) return null;
  let apiUrl;
  try {
    apiUrl = new URL(env.NEWS_API_URL);
  } catch {
    return null;
  }
  if (apiUrl.protocol !== "https:"
    || apiUrl.username
    || apiUrl.password
    || apiUrl.search
    || apiUrl.hash
    || !apiUrl.pathname.replace(/\/+$/, "").endsWith("/api")) return null;
  if (target === "staging" && apiUrl.hostname.toLowerCase() === PRODUCTION_API_HOST) return null;
  return `${apiUrl.toString().replace(/\/+$/, "")}/news/sitemap.xml`;
};

export async function onRequestGet({ env } = {}) {
  const sitemapUrl = getSitemapUrl(env);
  if (!sitemapUrl) {
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?><error>News sitemap is not configured for this deployment.</error>',
      { status: 503, headers: { "Content-Type": "application/xml; charset=utf-8" } },
    );
  }
  try {
    const response = await fetch(sitemapUrl, { redirect: "manual" });
    const headers = new Headers();
    headers.set("Content-Type", response.headers.get("Content-Type") || "application/xml");

    return new Response(response.body, {
      status: response.status,
      headers,
    });
  } catch (error) {
    console.error("Failed to fetch the Render news sitemap:", error);
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?><error>News sitemap is temporarily unavailable.</error>',
      {
        status: 502,
        headers: { "Content-Type": "application/xml; charset=utf-8" },
      },
    );
  }
}
