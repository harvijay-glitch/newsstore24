# Cloudflare Pages deployment

## Build settings

Create a Pages project connected to this GitHub repository with:

- Framework preset: **Vite**
- Root directory: leave blank (Cloudflare uses the repository root)
- Build command: `npm run build`
- Build output directory: `dist`
- Production branch: the repository's existing production branch
- Node.js version: **22.12 or newer** (Vite 8 requires Node.js 20.19+ or 22.12+)

Configure these frontend build variables in the Pages project:

- `VITE_BUILD_TARGET` — required; use `staging` for preview builds and `production` only for an explicitly approved production build.
- `VITE_API_URL` — required API base URL, ending in `/api`. Staging builds must use the separately provisioned staging backend.
- `VITE_SITE_URL` — required site origin. Use the actual Pages preview origin for staging and the production domain only for approved production builds.
- `VITE_GOOGLE_SITE_VERIFICATION` — optional Search Console verification token; the existing HTML also contains a verification tag.

These are frontend build variables, not secrets. Do not add MongoDB credentials, backend API keys, JWT secrets, or other backend secrets to Pages.
Builds fail if the target or either URL is missing. Staging builds reject the known production Render API and NewsStore24 production domain. The build/prerender scripts do not fall back to production endpoints. This check is not proof that an unknown API URL is connected to an isolated staging database; verify the staging backend's database and storage configuration separately.

The `/sitemap-news.xml` Pages Function also requires runtime variables `NEWS_BUILD_TARGET` (`staging` or `production`) and `NEWS_API_URL` (the matching API base ending in `/api`). Its staging mode rejects the known production Render host and returns `503` if either value is missing or invalid; it does not fall back to the production API. Keep these runtime variables aligned with the corresponding `VITE_BUILD_TARGET` and `VITE_API_URL` build variables. The prerenderer also rejects sitemap article URLs outside `VITE_SITE_URL` and rewrites static staging robots/sitemap references to that site origin.

The staging backend needs separate configuration by variable name. Set the cluster identity values from the MongoDB provider's trusted infrastructure inventory; the application refuses staging startup if any are missing or inconsistent:

- `NEWS_ENVIRONMENT` — set to `staging`.
- `MONGO_URI` — connect only to the independently verified staging cluster and database. GridFS article images use the same database.
- `MONGO_EXPECTED_HOST` and `MONGO_EXPECTED_DATABASE` — exact staging endpoint and database that must match `MONGO_URI`.
- `MONGO_CLUSTER_ID` and `MONGO_STAGING_CLUSTER_ID` — staging cluster identity; these must match each other and be distinct from production.
- `MONGO_PRODUCTION_HOST` and `MONGO_PRODUCTION_CLUSTER_ID` — trusted production identity used to reject staging targets that point to production.
- `FRONTEND_URL` — the exact Pages preview origin allowed by the existing CORS policy.
- `PUBLIC_SITE_URL` — the staging origin used for sitemap and canonical URLs.
- `NEWS_IMPORTER_ENABLED=false` — prevent the legacy GNews scheduled importer from running in staging.
- `JWT_SECRET` — staging-only signing secret; do not reuse the production value.
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `ADMIN_NAME` — optional staging admin bootstrap values; use a disposable staging account.
- `OPENROUTER_API_KEY` and `OPENAI_API_KEY` — only if real staging AI calls are separately approved; mocked tests do not need these.

Do not copy production credentials. Staging database isolation must include a separately provisioned cluster and a MongoDB account restricted to staging. Staging connections fail closed unless the URI host/database match their explicit expected values and the configured staging identity differs from the trusted production host and cluster identity. These settings must be obtained from the provider's infrastructure inventory; environment-variable labels alone do not independently prove account-level isolation. The repository has no Render staging manifest or verified staging endpoints, and the existing backend CORS policy does not automatically allow Pages preview origins.

## Full-source claim verification

RSS automation retrieves full article text only from the configured publisher allowlist. It checks each publisher's `robots.txt`, applies crawl delays and `Retry-After`, limits requests to HTTPS on the original publisher host, resolves and pins public IP addresses (rejecting private/reserved DNS answers), disables proxy inheritance, and does not bypass paywalls or follow cross-host redirects. DNS and HTTP requests have bounded timeouts and responses are size/content-type limited. If full text is blocked, stale, unavailable, or insufficient, no RSS draft is generated. Full article text is used transiently for generation and verification; the draft stores source metadata and exact claim-evidence excerpts, not the full publisher article.

The local source-retrieval and claim-verification tests use mocked HTTP and AI-provider responses. They do not prove that a publisher allows access, that a source is factually accurate, or that a staging provider/database is isolated. Before any staging scheduler test, use disposable staging services and verify publisher access, source freshness, evidence mappings, article/image persistence, SEO/sitemap behavior, and that failures leave articles unpublished.

## Pages-specific files

- `public/_redirects` preserves the legacy redirects configured in `vercel.json`.
- `public/_headers` keeps the production `X-Robots-Tag` behavior and marks the Pages project and branch preview URLs `noindex`.
- `public/_routes.json` limits Function invocations to `/sitemap-news.xml`.
- `functions/sitemap-news.xml.js` serves the existing sitemap URL from the API explicitly configured for the current Pages environment.

Keep the existing Vercel project and `vercel.json` until the Pages deployment has passed validation. This does not migrate or change Render or MongoDB.

## Staged deployment checklist

1. First provision and independently verify a staging backend, a non-production MongoDB database (GridFS images share that database), and staging-only media/provider configuration. Set `NEWS_IMPORTER_ENABLED=false` on the staging backend to prevent the existing GNews scheduler from running there. Keep AI generation mocked or use a separately approved staging provider configuration.
2. Connect a Pages preview deployment to the repository. Set `VITE_BUILD_TARGET=staging`, `VITE_API_URL` to the verified staging API, and `VITE_SITE_URL` to the Pages preview origin. Do not change DNS or attach the production domain.
3. Before enabling staging scheduler runs, confirm that only disposable staging data is present and the backend has no production database, image bucket, analytics, or publishing credentials.
4. Deploy to the temporary `pages.dev` URL. Confirm that page responses include `X-Robots-Tag: noindex`.
5. Open and reload `/`, each category route, `/daily-brief`, `/about`, `/contact`, `/privacy`, `/terms`, `/article/<staging-slug>`, and representative admin routes directly. Verify route navigation, prerendered HTML, titles, canonical URLs, robots metadata, structured data, and assets.
6. Verify `/sitemap.xml` remains the static sitemap and `/sitemap-news.xml` returns the staging API sitemap with XML content type and an appropriate upstream status.
7. Verify frontend API calls, including news listing, article details, admin login, and operations. The existing Render CORS policy may reject a `pages.dev` origin. Do not work around this with a permissive Pages proxy or exposed credentials; resolve preview-origin access through an explicitly approved staging backend configuration.
8. Check GA/GTM loading and client-side page-view events using staging-safe analytics settings.
9. Compare results with the existing Vercel deployment. Only consider production configuration or DNS changes after the preview has passed all checks and the backend-origin restriction has been resolved.
10. Any production cutover requires separate explicit approval and a final review of redirects, headers, canonical URLs, both sitemaps, API/admin behavior, SEO, and analytics. This checklist does not authorize DNS changes or removal of Vercel.

11. For RSS claim verification, first confirm the staging backend is configured with staging-only AI credentials and storage, then use a disposable staging story. Confirm source retrieval logs include each allowed publisher and outcome; robots-denied, paywalled, stale, incomplete, conflicting, or provider-error cases must remain unpublished. Do not use this test to exercise the existing GNews importer or external publishing.
