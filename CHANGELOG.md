# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/).

## [0.6.0] - 2026-12-14

### Added

- The `order-tracking` guide and the generated client snippet cover order reviews (API 0.7.0): `getOrderReview`, `rateOrder`, `getReviewByCode` and `rateByCode`, with the `ReviewForm` and `ReviewRequest` types. A review is private to the store; the buyer rates 1 to 5 stars after delivery.

## [0.5.0] - 2026-12-14

### Added

- The `StoreProfile` types (`get_store`'s answer and the generated client) have the optional `banners`: the home-page banners of the store that are showing now, in order (API 0.6.0; older APIs omit it). The `design-checklist` guide explains how to draw them: a carousel before the products, the wide and the phone picture, text and button over the picture (or the picture as the link), and the link as an https address (new tab) or a page of the store.

## [0.4.1] - 2026-12-12

### Changed

- The deployment guide (`get_integration_guide`, topic `deployment`) says that setting the store's external frontend address (in the dashboard: "Endereço da loja (front externo)") makes that address the store's own (`externalFrontendUrl`), that the platform then stops serving its own store page and that the store cannot also have a custom domain; the design hint no longer mentions the removed AI design studio.

### Added

- The `StoreProfile` types (`get_store`'s answer and the generated client) have the optional `externalFrontendUrl`: the store's own frontend (its main address), which the Ponteguai storefront points visitors to instead of rendering the store. Older APIs omit it.

## [0.4.0] - 2026-12-11

### Added

- `GET /health` also returns the server `version` (`{ "status": "ok", "version": "0.4.0" }`), so the API's platform health page (`GET /v1/admin/health`) shows which MCP release is running.
- **Sentry error monitoring** (project `mcp`), same variables and semantics as the API: `SENTRY_DSN` (empty = everything off), `SENTRY_ENVIRONMENT` (default `NODE_ENV`), `SENTRY_SAMPLE_RATE` (default 1), `SENTRY_TRACES_SAMPLE_RATE` (default 0); the release is the `package.json` version. It loads first (`instrument.js`, via `node --import` in `pnpm start`/`start:http` and the Docker `CMD`, and as the first import of `main.ts`), reports only unexpected errors (not invalid input, 401/403/404 or upstream 4xx), never sends PII, request bodies, cookies, `Authorization`, bearer tokens, query strings or tool arguments/results, and flushes on SIGTERM/SIGINT and before a crash exits. The README has a new Configuration section with the environment table.

## [0.3.0] - 2026-12-11

### Added

- **Orders arranged by the store** (public API 0.3.0): `get_store` returns `onlinePayments` (and an `onlinePaymentsNote` when false); the generated client's `StoreProfile`, `CheckoutResult` and `PublicOrder` have `onlinePayments` (optional: older APIs omit it, treat missing as true) and the new `takesOnlinePayments()` helper; the checkout, order-tracking, overview and design-checklist guides tell the page to label the button "Fazer pedido" instead of "Pagar" when `onlinePayments` is false, never offer a payment link, and show the order as "em verificação" (the store gets in touch to arrange the payment) after checkout and on the tracking page.

## [0.2.0] - 2026-12-11

### Added

- **Automatic deploy**: `release.yml` calls the new `deploy.yml` after publishing the image; it runs `ponteguai-infra/scripts/deploy.sh mcp <version>` on the VPS over SSH (start, health check, automatic rollback to the previous tag). Also runnable by hand (Actions > Deploy) to redeploy or roll back. No-op with a notice until the `production` environment has `DEPLOY_HOST`; setup in ponteguai-infra `docs/deploy.md#automatic-deploy`.
- **CEP lookup**: the generated client has `lookupPostalCode()` (`GET /v1/public/postal-codes/{postalCode}`, `null` on 404) and `PostalCodeAddress`; the checkout guide and the design checklist tell the page to prefill street, neighborhood, city and state when the CEP has 8 digits, never overwrite what the buyer typed, focus the number field and keep the form manual on 404/503 or older APIs.

## [0.1.0] - 2026-12-09

### Added

- **Release automation**: `release-pr.yml` opens/updates the `dev` → `main` release PR from the top `CHANGELOG.md` entry, `release.yml` tags `vX.Y.Z`, publishes the GitHub release and pushes the image `ghcr.io/<owner>/mcp:<version>` when `package.json` changes on `main`, and `scripts/check-release.mjs` (also the CI job "Version & CHANGELOG" on PRs to `main`) fails when `package.json`, the top changelog entry and the release tags disagree. `.github/copilot-instructions.md` documents the conventions.
- The MCP server reports the `version` of `package.json` (it used to be hard-coded as `0.1.0`).
- Store **test mode**: `get_store` returns `testMode` (and a `testModeNote` when true), the generated client's `StoreProfile` has `testMode`, `CheckoutResult` and `PublicOrder` have `isTest`, and the checkout, order-tracking, overview and design-checklist guides tell the page to show a visible test-mode notice.
- Quality tooling: ESLint 9 (flat config, type-aware typescript-eslint), `pnpm lint` / `pnpm lint:fix`.
- `pnpm test:coverage` (Node's built-in coverage: text table + `coverage/lcov.info`), thresholds enforced in CI only.
- GitHub Actions: CI (typecheck, lint, tests + coverage artifact, Docker build and `/health` smoke test), CodeQL,
  Dependabot, pull request template.
- Multi-stage `Dockerfile` (non-root, production dependencies only, `tini`, health check, HTTP mode on port 3100) and
  `.dockerignore`.
- `SECURITY.md` and this changelog.
- `list_products` reports the total of matching products (a second text block built from the API's `X-Total-Count`, omitted when the
  header is absent); `StorefrontApi.listProductsPage()`; the generated client has `listProductsPage()` returning `{ items, total }`
  (`total` is `null` without the header); the catalog guide explains the header.
- Product **brand and tags**: `list_products` returns `brand` and `tags` and accepts `brand` and `tags` filters (`query` now also matches the
  brand); new read-only `list_facets` tool (brands and tags of the published products with counts, from `GET /v1/public/stores/{slug}/facets`);
  `StorefrontApi.facets()`; the generated client's `Product` has `brand`/`tags`, `listProducts`/`listProductsPage` take `brand` and `tags`
  (sent as repeated `tag`), and `getFacets()`/`Facets` are new; the catalog guide covers brand pages, tag filters and older deployments
  without brands/tags.
- The generated client's `PublicOrder` has the optional `refund` and, per shipment, `trackingUrl` and `events` the order-tracking guide documents.

### Changed

- The CORS guide and README no longer list `<store-slug>.<platform domain>`: the platform removed subdomain stores (stores live at `<platform domain>/<slug>` or on a custom domain).
- The deployment guide describes how custom domains are set up now (the dashboard lists the DNS records: CNAME for a subdomain, A for a root domain; HTTPS is served by the hosting platform) and says that server-side proxies share one rate-limit IP unless trusted by the platform.

### Initial import

Baseline import: read-only storefront tools (`get_store`, `list_products`, `get_product`, `quote_cart`, `get_api_spec`,
`get_integration_guide`, `get_client_snippet`), stdio and stateless Streamable HTTP transports.
