# Admin foundation and RBAC implementation

## Current architecture

- The public site and admin UI are React/Vite; routes are declared in `src/App.jsx`.
- The API is Express with MongoDB/Mongoose. Admin APIs are declared in `server/routes/newsRoutes.js` and user administration is in `server/routes/authRoutes.js`.
- Login returns a JWT and the frontend stores the token and minimal user summary in local storage. Every protected API request reloads the user's role and active state from MongoDB; client route checks are UX only.
- Permissions are enforced by reusable `requirePermission`/`requireRole` middleware. The legacy `admin` value resolves to `administrator`; unknown/missing roles fail closed to Contributor permissions.
- `User` now supports the five roles, active-account state, and a migration marker. `News.createdBy` is indexed, excluded from public query projections, and remains unset on existing content.
- Existing account provisioning only sets Administrator role for newly inserted accounts; it does not overwrite existing role or active status.
- No migration or Super Admin bootstrap was run. No production database, deployment, environment, or DNS changes were made.

## Implemented role permissions

| Role | Server-enforced access |
|---|---|
| Super Admin | All implemented permissions, including user/role and audit management. |
| Administrator | Existing content, publishing, media, pages, analytics, monetization, and AI admin workflows; cannot manage users, roles, or system security. |
| SEO Manager | `seo:read` only. The SEO opportunity dashboard shows supplied estimates and coverage checks; live SEO reporting is not connected. |
| Editor | Read/manage/publish content and read/manage media. No delete, user, analytics, pages, or settings access. |
| Contributor | Create drafts and read/edit only their own draft News records. Cannot publish, feature, delete, or change ownership/status. |

The existing AI endpoints are not new features in this phase. They now require the content permission appropriate to their behavior. The pre-existing `GET /api/ai/summary/:id` endpoint mutates article fields and was implicitly publishing drafts; it is restricted to users with `content:publish` and now preserves the article's current publication status, so it cannot automatically publish a draft.

The separately scheduled external-news import and enrichment worker already publishes imported stories. This RBAC phase does not change that established ingestion workflow; if the no-automatic-publishing requirement is intended to prohibit that existing behavior too, it needs a separate explicit product decision.

## API and ownership rules

- `GET /api/auth/me` returns the canonical current role and active status.
- `GET/POST /api/auth/admin/users`, `GET /api/auth/admin/users/:id`, `PATCH /api/auth/admin/users/:id/role`, `PATCH /api/auth/admin/users/:id/active`, and audit endpoints require `users:manage` (Super Admin only).
- User create accepts a name, email, role, and initial password (at least 12 characters, at most 72 UTF-8 bytes for bcrypt). There is no public signup, invite, password-reset, account-delete, or 2FA workflow. Password hashes and tokens are never returned.
- Role changes and activation changes reject self-role changes and self-deactivation. They also prevent demoting/deactivating the last active Super Admin.
- Contributor ownership is assigned from the authenticated user, never accepted from request data. Lists are scoped to that user and `publishStatus: "draft"`; item reads/updates check both owner and draft state. Existing records are not auto-assigned.
- Content publication/deletion and user/security actions are recorded in the audit log. User/role updates and their audit records are transactional. Content audit records are written after the content operation and are not atomic with it; if audit storage fails, the content change may already have succeeded despite an error response. Refresh/check the content state before retrying.

## Explicit first-Super-Admin setup

1. Back up MongoDB and ensure the deployment supports transactions (normally a replica set).
2. Ensure an existing active Administrator account is available.
3. Run `npm run bootstrap-super-admin -- --email <existing-admin-email> --confirm <same-email>` from `server/`. The command promotes only that existing Administrator, refuses to proceed if an active Super Admin already exists, serializes with other Super Admin changes, and writes an audit event. It does not create credentials or print secrets.
4. Sign in with the promoted account and create additional accounts through `/admin/users`.

The bootstrap command was not run. User create/role/active operations and bootstrap fail closed with a clear 503 if MongoDB transactions are unavailable.

## Role migration and rollback

1. Back up MongoDB and review current account counts.
2. Run `npm run migrate-roles` in `server/` for a dry run. It reports only the number of legacy `admin` records.
3. After review, explicitly run `npm run migrate-roles -- --apply`. It maps `admin` to `administrator` and records `roleMigrationFrom: "admin"` plus an audit event. The migration is not automatic and was not executed.
4. A reviewed rollback is available with `npm run migrate-roles -- --rollback` for a dry run, followed by `npm run migrate-roles -- --rollback --apply`. It reverts only accounts still marked `roleMigrationFrom: "admin"` and still `administrator`; accounts whose roles changed later are left untouched. The migration and rollback are transactional and audited.
5. Unknown/missing roles resolve to Contributor permissions. Review those records manually; they are never automatically elevated.

## Validation performed

- `npm run build` at the repository root, including SEO prerendering.
- `npm run lint` at the repository root; it completes with existing warnings.
- `npm test` from `server/`; role mapping, permission boundaries, ownership policy, last-Super-Admin checks, and permission middleware tests pass.

No live database integration tests were run. In particular, transaction support and the Super Admin locking behavior must be verified in a non-production replica-set environment before rollout.

## SEO & News Opportunities Center

- The admin sidebar links to `/admin/seo-opportunities`. Read access uses existing `seo:read` or `content:read`; keyword, calendar, and article-mapping changes use existing `content:manage`. No roles or RBAC permission definitions were changed for this feature.
- The supplied 22-keyword catalog and suggested angles are a server-side starter configuration. Search volume, KD, and CPC remain estimates as supplied; there is no automatic database seed. Manual keyword overrides, deletions, and editorial plans are persisted only after an authorized user performs those actions.
- The overview maps keywords against published article primary/secondary keywords, legacy article keywords, and title text. This is coverage matching, not ranking/traffic data. Duplicate primary targets are flagged; assigning an already-used primary keyword requires a saved editorial reason.
- Recommendations are coverage-gap suggestions generated from the provided catalog and published articles. They are not live-news discovery. Search Console is not connected, and the dashboard explicitly identifies that limitation rather than presenting fake trending topics.
- The calendar records plans/statuses only; it never creates or publishes a News article. Article keyword assignments are written to `News.primaryKeyword` / `News.secondaryKeywords` and audited.
- SEO review suggestions are heuristics based on current article fields and timestamps. The existing public Article page already emits NewsArticle structured data and derives image alt text from its title; these existing behaviors are shown rather than mislabeled as missing.
- Manual testing with a transaction-capable non-production database and a staging login is still required. This feature was not deployed and no production data was modified.

### Live news discovery

- On-demand RSS feeds: BBC News World/Business/Technology, CNBC US Top News/International, and the Federal Reserve Board's official press-release feed. These sources were fetched successfully during implementation. The existing GNews integration remains unchanged and is not used by this read-only discovery feature.
- The RSS adapter parses source headlines, publisher links, and source publication timestamps; descriptions are used transiently for keyword matching and are not persisted. Source URLs are HTTPS allow-listed to the feed publisher. No API credentials or new dependencies are required.
- Feed refresh is explicit from the admin UI. In-process caching honors each RSS feed's `ttl` (with a configured minimum of 15 minutes for BBC/Federal Reserve and 60 minutes for CNBC); requests time out after 10 seconds, and partial failures leave other feeds usable. Opportunity records expire from discovery after 30 days; old items are not called breaking.
- Matching uses explicit keyword concepts/synonyms for the 22-keyword catalog. Similar stories with the same primary keyword within 72 hours are grouped, retaining publisher links. A maximum of 2,000 published articles is checked for existing coverage.
- Internal opportunity score: relevance (up to 40; headline matches weigh more than description-only mentions), freshness (up to 25), configured publisher reliability tier (up to 15), editorial angle (up to 10), and catalog priority (4–10), minus a coverage penalty (8–20). Labels are High (70+), Medium (45–69), and Low (below 45); these are editorial triage, not ranking predictions.
- Reviewed/researching/planned/dismissed state is stored per source story. Adding an opportunity to the calendar copies its source headline as a planning reference and does not create/publish an article. The shared editorial calendar prevents duplicate active plans for a primary keyword.
- Publisher RSS terms remain applicable. The dashboard retains source attribution and links to original pages rather than republishing feed descriptions. Confirm permitted organizational/internal use with each publisher before production use.
- Actual RSS fetch/parser/matcher tests ran during implementation. A staging UI/API test with a non-production database is still required before describing this as production-verified.

## Database planning for later phases

Use separate, indexed collections/documents for independent editorial and research domains rather than overloading the `News` article model:

- **Keyword**: normalized phrase, category/tags, priority, source, source/research date, metric values, metric provenance/status, and editor-managed status. Supplied search figures remain reference estimates and must never be silently refreshed or presented as verified.
- **Trend observation / opportunity**: provider, query/topic, observed time range, source URLs, publication times, region, provider-returned measurements, and verification/provenance state. Do not store an unsupported "trending" claim.
- **Editorial item**: title/idea, scheduled and due timestamps, category, target keyword references, assigned user references, status, and links to source observations. This is a planning record, not an article generator.
- **Search Console connection and snapshots**: property identifier and reporting snapshots. OAuth refresh credentials must remain server-side, encrypted at rest, and excluded from API responses/logs.
- **Technical audit issue**: URL, check identifier, severity, evidence, recommendation, first/last seen times, and resolution state.
- **Competitor domain / internal-link observation**: domain and provider-backed observations or links to existing published article IDs. Do not persist invented traffic, rankings, or link recommendations.

Each later integration should be isolated behind a backend service, have explicit provider/source attribution, bounded request rates, caching where licensed, and a clear disconnected/unavailable state. Add indexes based on measured query patterns and introduce schema changes with reviewed, reversible migrations. The RBAC phase itself adds the `AuditLog` and `RbacGuard` collections and no external integrations or secrets. The separately implemented SEO opportunity center uses `SeoKeyword` and `EditorialPlan` collections and adds no package dependencies.
