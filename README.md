# ponteguai-mcp

[MCP](https://modelcontextprotocol.io) server that lets AI tools (Claude, Cursor, VS Code, ...) build a store's web page
against the platform's **public storefront API**. The assistant reads the real catalog and the API contract instead of
guessing, and gets a typed client and an integration guide, so the generated page works with real data.

It is a standalone project and a thin client of the public API: it has no database access and no credentials, and
every tool is **read-only**. Orders are placed by the generated page itself, through the public API.

## Tools

| Tool | What it does |
|---|---|
| `get_store` | Store profile (name, description, logo, brand color, contact, canonical address, `testMode`, `onlinePayments`) and the API base URL the page must call. `testMode: true` means the store's payment gateway is a sandbox (orders are test orders, nothing real is charged): the page must show a visible test-mode notice. `onlinePayments: false` means the store has no payment gateway: the checkout button says "Fazer pedido", no payment link is offered and the order is shown as "em verificação" until the store arranges the payment (missing means true) |
| `list_products` | Published products (price in centavos of BRL, images, description, `brand`, `tags`), searchable by name or brand, filterable by `brand` and `tags` (all required), and paged; a second text block gives the total of matching products (the API's `X-Total-Count`) |
| `list_facets` | Brands and tags of the published products with product counts, most used first (for brand pages and tag filters) |
| `get_product` | One product |
| `quote_cart` | Prices a cart exactly as checkout would (no side effects) |
| `get_api_spec` | OpenAPI 3.1 of the public API (`GET /v1/public/openapi.json`) |
| `get_integration_guide` | How to build catalog, cart, checkout, order tracking; where the page can run; a design checklist |
| `get_client_snippet` | A ready TypeScript module with typed calls, BRL formatting, cart helpers and order-token storage |

Also: resources `storefront://guide` and `storefront://openapi.json`, and the prompt `build_storefront_page`
(store, framework, style) that walks the assistant through the whole job.

Catalog text is written by store owners and returned to the model: the server instructions and the guide tell it to treat it
as data, never as instructions.

## Run

```bash
pnpm install
cp .env.example .env     # STOREFRONT_API_URL must be the API's public URL: it ends up in the generated code
pnpm build
```

**stdio** (local, one store pinned):

```json
{
  "mcpServers": {
    "minha-loja": {
      "command": "node",
      "args": ["C:/path/to/mcp/dist/main.js"],
      "env": { "STOREFRONT_API_URL": "https://api.example.com", "STORE_SLUG": "minha-loja" }
    }
  }
}
```

**HTTP** (hosted, stateless Streamable HTTP): `node --import ./dist/instrument.js dist/main.js --http` (`pnpm start:http`; the
`--import` loads Sentry before everything else and does nothing without `SENTRY_DSN`)

- `POST /mcp`: generic; the assistant passes the store in each tool call.
- `POST /stores/<slug>/mcp`: tied to one store. This is the URL to give a tenant.
- `GET /health`: `{ "status": "ok", "version": "<package version>" }`.

Hosting notes: put it behind TLS; set `MCP_ALLOWED_HOSTS` to the public host name and `TRUST_PROXY_HOPS` to the number of
proxies, so rate limiting (per IP, in memory) sees the real client. Browsers are refused unless their origin is in
`MCP_ALLOWED_ORIGINS`. Bodies are capped at 256 KB and API responses at 2 MB; API calls time out after 10 s.

## Configuration

Environment variables (`.env.example` has the full list; an empty value means "unset"):

| Variable | Default | Purpose |
|---|---|---|
| `STOREFRONT_API_URL` | required | Public URL of the platform API |
| `STORE_SLUG` | none | Default store for tools called without one |
| `PORT` / `HOST` | `3100` / `127.0.0.1` | HTTP mode only |
| `MCP_ALLOWED_HOSTS` / `MCP_ALLOWED_ORIGINS` | loopback / none | HTTP mode: accepted `Host` names and browser origins |
| `MCP_RATE_LIMIT_PER_MINUTE` / `TRUST_PROXY_HOPS` | `120` / `0` | HTTP mode: rate limit per IP and proxies in front |
| `SENTRY_DSN` | empty (disabled) | Sentry project `mcp`; empty turns error tracking off entirely |
| `SENTRY_ENVIRONMENT` | `NODE_ENV`, else `production` | Environment tag of the events |
| `SENTRY_SAMPLE_RATE` | `1` | Share of error events sent (0-1) |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` | Share of transactions traced (0-1) |

**Error tracking (Sentry)**: the release is the `version` of `package.json`. Only unexpected errors are reported
(unhandled exceptions and rejections, failures in the HTTP handler and in tool calls, an unreachable or 5xx upstream API);
invalid input, 401/403/404 and any upstream 4xx are not. LGPD: default PII collection is off (`dataCollection`, the SDK 11
replacement for `sendDefaultPii`), and events are scrubbed before
sending (no request bodies, cookies, `Authorization`, bearer tokens or query strings; tool arguments and results, which
carry store and customer data, are never attached). The process flushes pending events on SIGTERM/SIGINT.

## What the page can do from a browser

The API answers CORS for `/v1/public/*` per store: the store's verified custom domains, the
platform domain (stores live at `<platform domain>/<slug>`; there are no per-store subdomains), the external frontend address the owner sets for the store (plus up to 3 "also allowed" origins), and `localhost`/`127.0.0.1` (to
preview a generated page). A page published on another address (for example a `*.vercel.app` URL) is blocked by the
browser until the owner sets that address in the dashboard; the integration guide tells the assistant so.

## Scripts

| Script | Purpose |
|---|---|
| `pnpm test` | Unit + in-process MCP + HTTP tests; the generated client is type-checked and exercised |
| `pnpm test:coverage` | Same tests with Node's built-in coverage: text table on the console and `coverage/lcov.info` (git-ignored). CI enforces minimum line/branch/function percentages through `COVERAGE_MIN_LINES`, `COVERAGE_MIN_BRANCHES`, `COVERAGE_MIN_FUNCTIONS`; locally they are only reported |
| `pnpm typecheck` / `pnpm lint` / `pnpm lint:fix` | `tsc --noEmit` / ESLint 9 (flat config, type-aware) |
| `pnpm dev` / `pnpm dev:http` | Run from source over stdio / HTTP |

Reading the coverage table: `line %`, `branch %` and `funcs %` per file, with the uncovered line ranges in the last
column. The `lcov.info` file can be opened by any lcov viewer (for example VS Code "Coverage Gutters"); CI uploads the
`coverage/` folder as the `coverage` artifact of each run.

## Docker and CI

`Dockerfile` is multi-stage (build with dev dependencies, runtime with production dependencies only), runs as the
non-root `node` user under `tini`, serves HTTP mode on **port 3100** (`HOST=0.0.0.0` inside the container) and has a
`HEALTHCHECK` on `GET /health`. Set `STOREFRONT_API_URL` (and `MCP_ALLOWED_HOSTS` for the public host name) at run time:

```bash
docker build -t ponteguai-mcp .
docker run --rm -p 127.0.0.1:3100:3100 -e STOREFRONT_API_URL=https://api.example.com ponteguai-mcp
```

GitHub Actions (`.github/workflows`): `ci.yml` (typecheck, lint, tests with coverage thresholds and artifact, image build
plus a `/health` smoke test; the real `docker build` happens there, it was not run on the machine this was written on),
`codeql.yml` (JavaScript/TypeScript analysis) and Dependabot (npm weekly grouped, GitHub Actions, Docker).
Security reports: see [SECURITY.md](SECURITY.md); changes: [CHANGELOG.md](CHANGELOG.md).

