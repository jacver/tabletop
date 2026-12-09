# F03: Deploy staging

- **Branch:** `chore/F03-deploy-staging`
- **Sessions:** `[F03] deploy-staging · plan`, `· build`, `· review`
- **Status:** Approved 2026-12-09, building

Items marked **Assumed** are defaults chosen by the plan session for the owner
to confirm or change. Items marked **Verify** were checked against current
docs or by running the tool; findings and sources are under Verified facts.
Two findings change the brief (see "Changes to the brief" below): Hyperdrive
gets Neon's **direct** connection string, not the pooled one, and the
Cloudflare Vite plugin is pinned to the **v1** line because v2 (released
2026-12-08) no longer reads Wrangler config files.

## Goal

A staging URL that serves the app over HTTPS, reads from Postgres through
Hyperdrive, and redeploys on every merge to `main` after running migrations.
It also answers the open hosting decision ("Cloudflare Workers or a Node
host?") with a measurement of Better Auth's password hash on staging, before
F04 writes any auth code.

## Changes to the brief

1. **Hyperdrive gets Neon's direct (non-pooled) connection string**, the same
   one migrations use. Cloudflare's Neon guide says to "uncheck the connection
   pooling checkbox" when copying the string for Hyperdrive. Hyperdrive is
   itself a transaction-mode pooler, so putting it in front of Neon's pooler
   stacks two poolers for no gain. The owner never gives anyone the pooled
   string.
2. **`@cloudflare/vite-plugin` stays on 1.x.** v2.0.0 went `latest` on
   2026-12-08 and "doesn't support Wrangler configuration files": it reads
   `cloudflare.config.ts` and goes with the new `cf` CLI, which is a release
   candidate. The brief asks for a Wrangler config, and both the Cloudflare
   TanStack Start guide and TanStack's hosting guide still document the
   v1 + `wrangler.jsonc` setup. Moving to v2 is a Follow-up.
3. **Static assets bypass the Worker**, so the `X-Robots-Tag` middleware
   alone can't cover "every response". Scope 6 adds a `public/_headers` file
   for assets.
4. **Staging deploys also run on manual dispatch** (any branch), not only on
   merges to `main`. The spike has to run on staging *and* be removed before
   the PR merges, so the branch must reach staging before merge.

## Scope

### 1. Dependencies (exact versions)

| Package | Version | Where | Why |
| --- | --- | --- | --- |
| `@cloudflare/vite-plugin` | `1.72.1` | devDependencies | Builds the Worker from Vite. Last 1.x; reads `wrangler.jsonc`. Not 2.x (see Changes 2) |
| `wrangler` | `4.171.0` | devDependencies | Deploy, rollback, types. **Exactly** the version the plugin depends on, so only one `workerd` binary is installed (4.171.1 pulled in a second one in the trial) |
| `better-auth` | `1.7.30` | dependencies | **Spike only.** Added and removed again before merge (Scope 9). F04 adds it back at its own version |

All were published more than 24 hours before 2026-12-09, so pnpm 12's
`minimumReleaseAge` doesn't block them. `pnpm-workspace.yaml` needs
`workerd: true` under `allowBuilds` (pnpm refuses its install script
otherwise). No `@cloudflare/workers-types`: `wrangler types` generates the
runtime types (Scope 3).

### 2. Wrangler config: `wrangler.jsonc` (new, repo root)

```jsonc
{
	"$schema": "node_modules/wrangler/config-schema.json",
	"name": "tabletop",
	"main": "@tanstack/react-start/server-entry",
	// Newest date the installed workerd supports (wrangler warns if later).
	"compatibility_date": "2026-12-01",
	"compatibility_flags": ["nodejs_compat"],
	"observability": { "enabled": true },
	"upload_source_maps": true,
	// Top level = local dev, `vite preview` and CI e2e. Never deployed.
	"hyperdrive": [
		{
			"binding": "HYPERDRIVE",
			"id": "00000000000000000000000000000000",
			"localConnectionString": "postgres://tabletop:tabletop@localhost:5432/tabletop"
		}
	],
	"vars": { "GIT_SHA": "dev" },
	"env": {
		"staging": {
			"name": "tabletop-staging",
			"workers_dev": false,
			"preview_urls": false,
			"routes": [{ "pattern": "<STAGING_HOST>", "custom_domain": true }],
			"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<HYPERDRIVE_ID>" }],
			"vars": { "GIT_SHA": "unknown" }
		}
	}
}
```

- **Two placeholders** come from the owner (Human steps): `<STAGING_HOST>`
  (e.g. `staging.example.com`) and `<HYPERDRIVE_ID>`. Neither is a secret;
  both are committed. Until they exist the build session leaves the
  placeholders in and does everything that doesn't deploy.
- The top-level `localConnectionString` repeats the throwaway credentials
  from `compose.yaml` (not secrets, rule 8). `hyperdrive`, `vars` and
  `routes` are non-inheritable, so staging gets its own and never sees the
  local string. The zeros id is never deployed (a mistaken top-level deploy
  fails on it, which is the safe outcome).
- `GIT_SHA` is overwritten at deploy time with `--var` (Scope 7).
- **Assumed:** `workers_dev: false` and `preview_urls: false`, so the custom
  domain is staging's only URL.
- **Assumed:** Worker name `tabletop-staging` (codename, not the product
  name; it's not user-facing).

### 3. Vite and TypeScript

- **`vite.config.ts`:** add `cloudflare({ viteEnvironment: { name: "ssr" } })`
  first in `plugins`, enabled when `!isTest`. **Keep it on in SPA mode.**
  Verified by trial: `build:spa` still builds an SSR environment to prerender
  the shell, and without the plugin it fails to resolve `cloudflare:workers`.
  With it, `dist-spa/client/index.html` is produced and the build exits 0
  (a `Request.cf` fetch error is printed in sandboxes without network; it's
  harmless). In test mode, add `resolve.alias` `cloudflare:workers` →
  `src/test/cloudflare-workers-stub.ts` (exports `env = {}`), because the
  unit test that imports `routeTree.gen` would otherwise pull in a server
  route and fail to resolve it (verified).
- **Generated Worker types:** script `cf-typegen` = `wrangler types`. Commit
  the output `worker-configuration.d.ts` (like `routeTree.gen.ts`, so a clean
  clone type-checks), add it to `include` in **both** `tsconfig.app.json` and
  `tsconfig.node.json` (the node project includes all of `src`; without it
  `tsc -b` fails on `cloudflare:workers`, verified), and exclude it from Biome.
  CI regenerates it and fails on a diff (Scope 7), like the migration check.
- `pnpm dev` and `pnpm preview` now run the server in `workerd` (the plugin's
  dev/preview server). Ports stay the same.

### 4. Environment: `src/env.ts` and the one Workers bridge

- Extend `envSchema`:
  - `HYPERDRIVE`: optional object with `connectionString` (postgres URL, same
    check as `DATABASE_URL`). Parse the binding by reading the property (the
    build checks Zod reads it from the binding object; if not, map
    `{ connectionString: env.HYPERDRIVE?.connectionString }` in the bridge).
  - `GIT_SHA`: `z.string().min(1).optional()`.
  - `SPIKE_TOKEN`: `z.string().min(32).optional()` (**spike only**, removed
    with it).
- Add `requireConnectionString(env: Env): string`: Hyperdrive's string when
  present, else `DATABASE_URL` (Node host fallback), else throw
  `Error("No database connection: set the HYPERDRIVE binding or DATABASE_URL.")`.
- **New `src/server/worker-env.ts`**: the only module that imports
  `cloudflare:workers`. It exports `getEnv(): Env` returning
  `parseEnv(env)`, called **inside each handler, per request** (no
  module-level parsed env, no cache). A Node host would replace this one file
  with `parseEnv(process.env)`. It doesn't read variables by name, so rule 5
  holds in spirit; Follow-up to say so in `CLAUDE.md`.

### 5. Health route: `GET /api/health`

- **`src/server/health.ts`** exports `checkHealth(env: Env): Promise<Response>`:
  1. `new Client({ connectionString: requireConnectionString(env),
     connectionTimeoutMillis: 5000 })` from `pg`, created **per call**.
  2. `await client.connect()`, then `createDb(client).execute(sql\`select 1\`)`.
  3. 200 `{ "status": "ok", "sha": env.GIT_SHA ?? "unknown" }`.
  4. Any error, including a missing connection string: 503
     `{ "status": "error", "sha": … }`. **No error message, host or stack in
     the body**; log the error with `console.error` (it lands in Workers
     Logs).
  5. `finally`: `await client.end()` wrapped so a failure there can't change
     the response.
  6. Header `Cache-Control: no-store` on both.
- **`src/routes/api/health.ts`**: server route (`createFileRoute("/api/health")`
  with `server.handlers.GET`) that returns `checkHealth(getEnv())`. No logic
  in the route file.
- No auth, no other data (it's public by design). No module-level `Client`,
  pool or db instance anywhere (risk: module state on Workers).

### 6. `X-Robots-Tag: noindex` on every response

- **`src/start.ts`** (new): `createStart(() => ({ requestMiddleware: [noindex,
  csrf] }))` where `noindex` is a `createMiddleware().server(...)` that calls
  `next()` and sets `X-Robots-Tag: noindex` on `result.response.headers`
  (verified on SSR HTML, server routes and the 503 path).
- **Keep CSRF protection:** TanStack Start installs its CSRF middleware for
  server functions only when there is no `src/start.ts`. Defining one turns
  it off, so add `createCsrfMiddleware({ filter: (ctx) => ctx.handlerType ===
  "serverFn" })` explicitly.
- **`public/_headers`** (new; `public/` doesn't exist yet):
  ```
  /*
    X-Robots-Tag: noindex
  ```
  Workers serves static assets without running the Worker, and `_headers`
  rules apply only to those. Verified with `wrangler dev` on the built output.
  `vite preview` does **not** apply `_headers`, so the local e2e test checks
  HTML and API responses only; the staging test checks an asset too.
- **Assumed:** always on, in every environment (there is no production yet).
  The launch feature makes it environment-specific (Follow-up).
- **Assumed: no access wall** (no Cloudflare Access, no basic auth).

### 7. CI: deploy job in `.github/workflows/ci.yml`

**Triggers:** add `workflow_dispatch:` (no inputs) to the existing
`pull_request` and `push: main`. Everything else in the `ci` job stays.

**`ci` job, one new step** after `pnpm lint`: `pnpm cf-typegen`, then a step
`worker types match config` that fails when `git status --porcelain --
worker-configuration.d.ts` is non-empty (same shape and message style as
`migrations match schema`).

**New job `deploy-staging`:**

```yaml
  deploy-staging:
    name: deploy-staging
    needs: ci
    if: github.event_name == 'workflow_dispatch' || (github.event_name == 'push' && github.ref == 'refs/heads/main')
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    concurrency:
      group: deploy-staging
      cancel-in-progress: false
```

Steps, in order (each later step runs only if all earlier ones passed):

1. checkout (`persist-credentials: false`), `pnpm/action-setup`,
   `actions/setup-node`, `pnpm install --frozen-lockfile`: same pinned SHAs
   as `ci`.
2. **`migrate staging`**: `pnpm db:migrate` with
   `env: DATABASE_URL: ${{ secrets.STAGING_DATABASE_URL }}`. A failure stops
   the job here, before anything is deployed.
3. **`build for staging`**: `pnpm build` with `env: CLOUDFLARE_ENV: staging`
   (the plugin picks the Wrangler environment at build time; `--env` on
   `wrangler deploy` is ignored with the plugin).
4. **`deploy`**: `pnpm exec wrangler deploy --var "GIT_SHA:${{ github.sha }}"
   --message "${{ github.sha }}"` with `env: CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID` from secrets. Wrangler reads the build's
   `.wrangler/deploy/config.json` redirect, so no `--config`. The SHA in the
   message makes `wrangler versions list` readable for rollbacks.
5. **`wait for new version`**: poll `https://<STAGING_HOST>/api/health` every
   5 s for up to 2 min until `.sha` equals `${{ github.sha }}` and `.status`
   is `ok`; fail otherwise. This is the "health route shows the new SHA"
   check, automated.
6. `pnpm exec playwright install --with-deps chromium`, then
   **`pnpm e2e:staging`** with `env: STAGING_URL: https://<STAGING_HOST>`,
   `EXPECTED_SHA: ${{ github.sha }}`.
7. On failure, upload `playwright-report-staging/` (same upload action and
   settings as `ci`).

Decisions in this job:

- **Relation to the merge rule.** `deploy-staging` never runs on
  `pull_request`, where it shows as skipped. The merge rule still checks only
  `ci`. A red `deploy-staging` on `main` means staging is behind `main`: the
  next session fixes it in a `fix/` branch before anything else merges
  (README says so). Under `workflow_dispatch`, `ci` runs first, so nothing
  red reaches staging.
- **No `cloudflare/wrangler-action`.** It would be another third-party action
  to pin, and it installs its own Wrangler. `pnpm exec wrangler` uses the
  lockfile's version.
- **No GitHub Environment** (`environment: staging`): Environments aren't
  available for private repos on GitHub Free. Repository secrets are used.
- **Concurrency:** one deploy at a time, never cancelled mid-run. GitHub
  keeps only the newest *pending* run per group, so if merges land faster
  than deploys an intermediate commit may be skipped. The newest one still
  deploys. Acceptable for staging.
- **Secrets exposure:** repository secrets are available to workflow runs from
  same-repo branches, so a PR that edits `ci.yml` could read them. Acceptable
  for a solo private repo; recorded under Risks.
- Top-level `permissions: contents: read` is enough; no job needs more.

### 8. Migration rule (new, for README and later `CLAUDE.md`)

**Migrations must be backwards-compatible with the version currently
deployed.** Migrations run before the new Worker version goes live, and a
rollback (Scope 10) changes code but never the schema. So a migration
may add tables, nullable columns, or columns with defaults, and indexes. It
must not drop or rename anything the deployed code reads. Do those in two
releases: expand (add new, deploy code that uses it), then contract (drop the
old in a later PR). Follow-up adds this as `CLAUDE.md` rule 9.

### 9. Password-hash spike (temporary; removed before merge)

**Route:** `src/routes/api/spike/hash.ts`, `POST /api/spike/hash?config=default|owasp`.

- Reads `SPIKE_TOKEN` via `getEnv()`. If it's unset, or the `X-Spike-Token`
  header doesn't match, respond **404** (don't confirm the route exists).
  Compare SHA-256 digests of both values (Web Crypto), not the raw strings.
- `config=default` (the default): `hashPassword("spike-password-not-a-secret")`
  from **`better-auth/crypto`** (no auth setup needed; verified). Better Auth
  resolves it through `@better-auth/utils/password`, whose `workerd` export
  condition picks the `node:crypto` scrypt build: N=16384, r=16, p=1,
  dkLen=64, about 32 MiB per hash.
- `config=owasp`: `node:crypto` `scrypt` with **N=2^15, r=8, p=3**, dkLen 64,
  `maxmem` sized to fit. That is the lowest OWASP setting that uses the same
  32 MiB. Better Auth's default does about a third of the work OWASP asks for
  at that memory (N·r·p = 2^18 against 3·2^18). Measuring both shows whether
  Workers can run a *properly tuned* hash, not just the default. F04 can pass
  a custom hasher to Better Auth.
- Responds `{ "config", "inWorkerMs" }`. `inWorkerMs` is `performance.now()`
  around the hash. **On deployed Workers this reads ~0**: timers only advance
  after I/O (Spectre mitigation). It's kept to show that, and because it is
  meaningful under local `wrangler dev`. **CPU time comes from Workers Logs**
  (`$workers.cpuTimeMs`, `$workers.wallTimeMs`, outcome).
- `X-Robots-Tag` and `Cache-Control: no-store` apply as usual.
- The build session checks the **built** server bundle uses `node:crypto`'s
  scrypt and not `@noble/hashes` (grep `dist/server`), and records which.

**Protocol:**

1. **Local, build session:** `pnpm build`, `pnpm exec wrangler dev` (which
   applies the local `SPIKE_TOKEN` from `.dev.vars`, gitignored, value made
   up locally and never committed). 20 sequential requests per config. Record
   `inWorkerMs` min/median/p95/max. This is workerd on the container's CPU,
   for comparison only.
2. **Staging, owner:** after the first dispatch deploy, the owner sets the
   Worker secret `SPIKE_TOKEN` (Human steps) and runs, from their own
   machine, with the token in a shell variable:
   ```bash
   H="https://<STAGING_HOST>/api/spike/hash"
   # baseline: wrong token → 404 (network + routing only)
   for i in $(seq 20); do curl -s -o /dev/null -w '%{http_code} %{time_total}\n' -X POST "$H"; done
   for c in default owasp; do
     for i in $(seq 20); do curl -s -o /dev/null -w "$c %{http_code} %{time_total}\n" -X POST -H "X-Spike-Token: $SPIKE_TOKEN" "$H?config=$c"; done
   done
   # concurrency: 10 at once, default config
   seq 10 | xargs -P10 -I{} curl -s -o /dev/null -w 'par %{http_code} %{time_total}\n' -X POST -H "X-Spike-Token: $SPIKE_TOKEN" "$H"
   ```
   Then in the dashboard (Workers & Pages → `tabletop-staging` →
   Observability → Logs, filtered to path `/api/spike/hash`) copies
   `cpuTimeMs`, `wallTimeMs` and the outcome for those invocations. The owner
   pastes **numbers only** into the PR. The token never goes in the PR, the
   chat or the repo.
3. **Plan:** run 2 on whatever plan the account is on (Free by default). If
   the result is "Workers Free: no" (expected, see Verified facts), the owner
   decides whether to subscribe to Workers Paid (US$5/month minimum) and
   re-run step 2, or go straight to the Node host.
4. The build session writes all numbers into **Spike results** below, and
   the decision.
5. **Remove before merge:** delete the route, `SPIKE_TOKEN` from
   `src/env.ts`, and `better-auth` from `package.json`/lockfile in a commit on
   the branch. The owner deletes the Worker secret. The squash merge then has
   no spike code.

**Decision rule** (sequential runs, `default` and `owasp` judged separately;
the outcome is set by `owasp`, because "don't weaken the hash to fit"):

| Result on staging | Decision |
| --- | --- |
| Free plan: 20/20 succeed **and** max `cpuTimeMs` ≤ 10 | Stay on Workers Free |
| Paid plan: 20/20 succeed, p95 `cpuTimeMs` ≤ 1,000, client p95 `time_total` minus baseline median ≤ 1 s, and the 10-way concurrency run has no `exceededMemory`/`exceededCpu` | Workers Paid |
| Anything else | Node host. F04 is planned against it, and a follow-up feature moves staging |

Never lower N, r or p, or pick a weaker algorithm, to pass a row.

### 10. Docs: README

New section **Environments**:

- Table: local (`pnpm dev`, Docker Postgres), CI (service container),
  staging (`https://<STAGING_HOST>`, Neon `staging` branch through
  Hyperdrive, deploys on every push to `main` and on manual dispatch).
- How a deploy runs (Scope 7 steps), and that `deploy-staging` isn't part of
  the merge rule but a red one must be fixed first.
- **Secret names** (values never in the repo): GitHub Actions secrets
  `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STAGING_DATABASE_URL`.
  No Worker secrets in steady state (the Hyperdrive config holds the
  database credentials).
- **Deploy a branch to staging:** Actions → CI → Run workflow → pick the
  branch (it runs `ci` first).
- **Roll back:** dashboard (Workers & Pages → `tabletop-staging` →
  Deployments → ⋯ → Rollback), or
  `pnpm exec wrangler versions list --name tabletop-staging` (find the
  version whose message is the good SHA) then
  `pnpm exec wrangler rollback <VERSION_ID> --name tabletop-staging --message "<why>"`
  (`--name`, not `--env`: after a build Wrangler follows the plugin's
  redirected config, so naming the Worker is unambiguous)
  (needs `wrangler login` or `CLOUDFLARE_API_TOKEN`). A rollback **doesn't
  undo migrations**, which is why the migration rule exists. The next push to
  `main` deploys again, so fix forward.
- The **migration rule** (Scope 8).
- Local: `pnpm dev` and `pnpm preview` run in `workerd` and reach Postgres
  through the binding's `localConnectionString` (Docker Postgres, same as
  `DATABASE_URL`); `pnpm e2e` now needs Postgres running.
- Commands table: `pnpm cf-typegen`, `pnpm e2e:staging`.

### 11. Playwright

- **`tests/e2e/health.spec.ts`** (runs in `pnpm e2e`, against `vite preview`
  in workerd, so it proves `pg` + `nodejs_compat` work in the real runtime).
- **`playwright.staging.config.ts`** (new): `testDir: "tests/staging"`,
  `baseURL: process.env.STAGING_URL` (throw a clear error when it's unset),
  no `webServer`, Chromium only, retries 2 on CI, reporter as the other
  configs with `outputFolder: "playwright-report-staging"` (add it to
  `.gitignore`). Script `e2e:staging` = `playwright test --config
  playwright.staging.config.ts`.
- **`tests/staging/smoke.spec.ts`**: the staging tests below. `tests/staging`
  is outside `tests/e2e`, so the other two configs never pick it up.

### Files the build touches

New: `wrangler.jsonc`, `worker-configuration.d.ts` (generated),
`public/_headers`, `src/start.ts`, `src/server/worker-env.ts`,
`src/server/health.ts`, `src/server/health.int.test.ts`,
`src/routes/api/health.ts`, `src/test/cloudflare-workers-stub.ts`,
`playwright.staging.config.ts`, `tests/e2e/health.spec.ts`,
`tests/staging/smoke.spec.ts`. Temporary (gone before merge):
`src/routes/api/spike/hash.ts`.

Changed: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`,
`vite.config.ts`, `tsconfig.app.json`, `tsconfig.node.json`, `biome.json`
(ignore `worker-configuration.d.ts`), `src/env.ts`, `src/env.test.ts`,
`src/routeTree.gen.ts` (regenerated), `.github/workflows/ci.yml`,
`.gitignore` (`.dev.vars*`, `playwright-report-staging`), `.env.example`
(comment only: `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`
overrides the local string if your Postgres differs), `README.md`, and this
spec (status, Spike results, Follow-ups).

## Out of scope

- Production environment and its domain (a later launch feature)
- Auth (F04), R2 storage, email
- Per-PR preview deployments (Workers preview URLs are disabled)
- An access wall in front of staging (**Assumed** not needed yet)
- Moving to `@cloudflare/vite-plugin` 2.x / `cloudflare.config.ts` / `cf`
- A Node-host deployment. If the spike picks it, a follow-up feature builds
  it; F03 still ships the Workers staging that measured it
- Running Vitest inside workerd (`@cloudflare/vitest-pool-workers`)
- A least-privilege database role for the app (staging uses Neon's owner role)

## Verified facts

Checked 2026-12-09. `developers.cloudflare.com` was read directly (pages as
`…/index.md`). `tanstack.com`, `better-auth.com` and `neon.com` don't
resolve from this cloud session, so TanStack docs came from
`TanStack/router` (`main`, `docs/start/framework/react/guide/`), Neon's from
`neondatabase/website` (`main`), Better Auth from its npm tarball, and
GitHub's from `github/docs`. Versions and dates from the npm registry.
"Trial" means the plan session ran it in a scratch copy of `main` (Node
26.13.1); nothing from the trial is committed.

| Item | Finding | Source |
| --- | --- | --- |
| TanStack Start on Workers | Current official setup: `@cloudflare/vite-plugin` + `wrangler`, `cloudflare({ viteEnvironment: { name: "ssr" } })` in Vite, `wrangler.jsonc` with `main: "@tanstack/react-start/server-entry"`, deploy with `vite build` then `wrangler deploy`. Bindings via `import { env } from "cloudflare:workers"`. TanStack's guide adds `compatibility_flags: ["nodejs_compat"]`. | developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start (modified 2026-11-05); TanStack/router `guide/hosting.md` |
| Vite plugin v2 | 2.0.0 published 2026-12-08, now `latest`: "loads configuration from `cloudflare.config.ts` and doesn't support Wrangler configuration files"; migrate with `npx cf migrate`. `cf` 1.0 is a release candidate. Last 1.x is 1.72.1 (2026-12-04), peer `vite ^6.1 \|\| ^7 \|\| ^8`, depends on `wrangler 4.171.0`. | `cloudflare/workers-sdk` `packages/vite-plugin-cloudflare/CHANGELOG.md`; developers.cloudflare.com/cf; npm registry |
| Wrangler environments with the plugin | Select with `CLOUDFLARE_ENV=staging` at build time; the build writes a flattened `wrangler.json`. "specifying `CLOUDFLARE_ENV` when running `vite preview` or `wrangler deploy` will have no effect." Bindings and `vars` are non-inheritable. | developers.cloudflare.com/workers/vite-plugin/reference/cloudflare-environments; /workers/wrangler/environments |
| Staging build (trial) | `CLOUDFLARE_ENV=staging pnpm build` → `dist/server/wrangler.json` with `name: tabletop-staging`, the staging binding, `nodejs_compat`. `wrangler deploy --dry-run --var GIT_SHA:abc123` lists `env.HYPERDRIVE` and `env.GIT_SHA`; total upload 1,322 KiB, 291 KiB gzipped. | Trial |
| SPA build (trial) | Without the plugin in SPA mode, `build:spa` fails: "Rolldown failed to resolve import `cloudflare:workers`". With it, exit 0 and `dist-spa/client/index.html` exists. | Trial |
| Local runtime (trial) | `vite preview` in workerd: `/api/health` → 200 `{"status":"ok"}` via `localConnectionString` + `pg` 8.23.1; → 503 with Postgres stopped; `x-robots-tag: noindex` on HTML and API from `src/start.ts` middleware. `vite preview` doesn't apply `public/_headers` to assets; `wrangler dev` on the built output does. | Trial |
| Types (trial) | `wrangler types` writes `worker-configuration.d.ts` (~17k lines, includes runtime types and `declare module 'cloudflare:workers'`). `tsc -b` passes when it's in both tsconfigs' `include`. | Trial |
| Vitest (trial) | Unit project fails to resolve `cloudflare:workers` via `routeTree.gen` → server route; a test-mode alias to a stub fixes it (9/9 pass). | Trial |
| CSRF middleware | "If your app does not define `src/start.ts`, TanStack Start installs its CSRF middleware automatically for server functions. If you define a custom `src/start.ts`, add `createCsrfMiddleware()` explicitly." Global request middleware "runs before every request, including server routes, SSR and server functions". | TanStack/router `guide/middleware.md` |
| Server routes | `createFileRoute(path)({ server: { handlers: { GET } } })` in `src/routes/`; `routes/api/health.ts` → `/api/health`. | TanStack/router `guide/server-routes.md` |
| Workers CPU limits | Free: **10 ms** CPU per HTTP request, 100,000 requests/day. Paid: **5 min** max, **default 30 s** (`limits.cpu_ms`). Memory 128 MB per isolate on both. Exceeding CPU → error 1102, outcome `exceededCpu`. "Each isolate has some built-in flexibility … If your Worker starts hitting the limit consistently, its execution will be terminated." | developers.cloudflare.com/workers/platform/limits |
| Workers pricing | Paid: US$5/month minimum; 10M requests and 30M CPU-ms included per month, then $0.02 per million CPU-ms. | developers.cloudflare.com/workers/platform/pricing |
| Hyperdrive by plan | Included on Free and Paid. Free: 100,000 queries/day, ~20 origin connections per config, 10 configs. Paid: unlimited queries, up to 1,500 connections. Pooler runs in transaction mode. | developers.cloudflare.com/hyperdrive/platform/pricing, /limits, /concepts/connection-pooling |
| Hyperdrive + Neon | "Select the `psql` and **uncheck the connection pooling** checkbox." Cloudflare recommends a dedicated role for Hyperdrive. | developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon |
| Hyperdrive local dev | `localConnectionString` on the binding, or env `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING>`; no pooling or caching locally. | developers.cloudflare.com/hyperdrive/configuration/local-development |
| Neon Postgres 18 | "Neon supports Postgres 14, 15, 16, 17, 18, and 19. Postgres 18 is the default." (page updated 2026-11-18). Cloudflare's provider table still says "Neon currently runs Postgres 15.x"; that row is stale. | `neondatabase/website` `content/docs/reference/compatibility.md` |
| Better Auth hasher | `better-auth@1.7.30` (2026-12-07) exports `./crypto` with `hashPassword` / `verifyPassword`, importable without configuring auth. It re-exports `@better-auth/utils/password`, whose exports map has `workerd` and `node` conditions → `node:crypto` scrypt, else `@noble/hashes` pure-JS scrypt. Params N=16384, r=16, p=1, dkLen=64, NFKC-normalised password, 16-byte salt. | npm tarballs `better-auth@1.7.30`, `@better-auth/utils@0.5.2` (`dist/crypto/password.mjs`, `package.json` exports, `dist/password.node.mjs`) |
| scrypt on Workers | `node:crypto` scrypt is implemented natively in workerd (`src/node/internal/crypto_scrypt.ts`). The Workers crypto docs list `argon2` as **not supported**, so Argon2id isn't an option on Workers. | `cloudflare/workerd` source; developers.cloudflare.com/workers/runtime-apis/nodejs/crypto |
| Timers on Workers | Deployed Workers: `performance.now()` and `Date.now()` "only advance or increment after I/O occurs"; locally they advance normally. CPU and wall time per invocation are in Workers Logs as `$workers.cpuTimeMs` / `$workers.wallTimeMs` (rounded down to whole ms). | developers.cloudflare.com/workers/runtime-apis/performance; /workers/observability/logs/workers-logs |
| Hash cost baseline (trial) | Better Auth's Node hasher on this container (4 vCPU), 20 runs: 69–100 ms wall, 68–100 ms CPU, median ~79 ms. That is ~7× the Free plan's 10 ms, so Free is expected to fail; Paid's 30 s default is far away. Staging numbers decide, not these. | Trial (`process.cpuUsage`) |
| OWASP scrypt | Minimum settings with similar strength: N=2^17 r=8 p=1 (128 MiB), N=2^16 r=8 p=2, **N=2^15 r=8 p=3 (32 MiB)**, N=2^14 r=8 p=5, N=2^13 r=8 p=10. 128 MiB settings can't fit a 128 MB isolate. | `OWASP/CheatSheetSeries` `Password_Storage_Cheat_Sheet.md` |
| Static asset headers | `_headers` in the assets directory applies to static asset responses only, "not applied to responses generated by your Worker code". | developers.cloudflare.com/workers/static-assets/headers |
| Version metadata / SHA | `wrangler deploy --var key:value` injects a var (doc example uses the git hash); `--message` and `--tag` label the version. A `version_metadata` binding exists too; `--var` is simpler and works locally. | developers.cloudflare.com/workers/wrangler/commands/workers (`deploy`), /runtime-apis/bindings/version-metadata |
| Rollback | `wrangler rollback [VERSION_ID]` (default: the version before the latest) or dashboard → Deployments → Rollback. Only the 100 most recent versions; older than 30 days may be deleted. "Resources connected to your Worker will not be changed during a rollback." | developers.cloudflare.com/workers/versions-and-deployments/rollbacks; /wrangler/commands/workers |
| Custom domains | Cloudflare creates the DNS record and certificate; needs an active zone. `routes` with `custom_domain: true`; adding `routes` makes `workers_dev` default to false on the next deploy. | developers.cloudflare.com/workers/configuration/routing/custom-domains, /workers-dev |
| CI auth | Secrets `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers", scoped to one account and zone) and `CLOUDFLARE_ACCOUNT_ID`; the workflow runs `wrangler deploy`. | developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions |
| GitHub Environments | "For access to environments, environment secrets, and deployment branches in private or internal repositories, you must use GitHub Pro, GitHub Team, or GitHub Enterprise." | `github/docs` `data/reusables/gated-features/environments.md` |
| Docker Hub in cloud sessions | Resolved by PR #6: `compose.yaml` and CI now pull `public.ecr.aws/docker/library/postgres:18-alpine`, a mirror of Docker's official image, so Docker Hub's anonymous pull limit (`429` in the plan session) no longer applies. In the build session `pnpm db:up` still failed, for a different reason: the mirror redirects layer downloads to a CloudFront host that this session's network policy doesn't allow. The apt Postgres 16 fallback (F02) was used; CI (Postgres 18) is the reference. | Plan session; build session, 2026-12-09 |

Couldn't check: TanStack's and Better Auth's own sites (unreachable; used
their repos/tarballs); the exact API token permissions a custom-domain deploy
needs (the build finds out on the first deploy, see Human steps).

## Acceptance criteria (test names)

Unit (`src/env.test.ts`):
- `env accepts a hyperdrive binding with a postgres connection string`
- `env rejects a hyperdrive binding without a postgres connection string`
- `requireConnectionString prefers hyperdrive over DATABASE_URL`
- `requireConnectionString throws when neither is set`
- existing env tests stay green

Integration (`src/server/health.int.test.ts`, real Postgres via
`inject("testDatabaseUrl")`):
- `health route returns ok and a commit sha`: 200, `{ status: "ok", sha }`
  equal to the `GIT_SHA` passed in, `cache-control: no-store`
- `health route returns 503 when the database is unreachable`: connection
  string pointing at `127.0.0.1:1`; 503, `status: "error"`, and the body has
  only `status` and `sha` (no error text)
- `health route uses the hyperdrive connection string when present`

E2E (`tests/e2e/health.spec.ts`, `pnpm e2e`, workerd via `vite preview`):
- `health endpoint answers ok from the workers runtime`
- `responses carry x-robots-tag noindex` (home page and `/api/health`)
- existing `pnpm e2e` and `pnpm e2e:spa` stay green (SPA rule 3)

Staging (`tests/staging/smoke.spec.ts`, `pnpm e2e:staging`, run by
`deploy-staging`):
- `staging smoke test loads the home page over https`: final URL is
  `https:`, status 200, heading and title are `APP_NAME`
- `responses on staging carry x-robots-tag noindex`: home page,
  `/api/health`, and one stylesheet URL read from the page (static asset path)
- `staging health shows the deployed commit sha`: `/api/health` is ok and
  `sha` equals `EXPECTED_SHA` (skipped when it's unset, for manual runs)

Static checks (review reads `ci.yml`):
- `deploy-staging needs ci and runs only on push to main or manual dispatch`
- `migrations run before deploy in the same job`, `secrets are only read in
  deploy-staging`, every new `uses:` pinned to a full SHA

Process checks (recorded with run URLs in the PR):
- `a manual dispatch deploys the branch to staging` (first deploy, before the
  spike)
- `a merge to main deploys without manual steps`: after merge, the `main` run
  has a green `deploy-staging` and `/api/health` shows the merge commit's SHA
  (checked by the fix/merge session)
- `a failing migration stops the deploy`: throwaway commit on the PR branch
  that sets `migrate staging`'s `DATABASE_URL` to
  `postgres://nobody:nothing@127.0.0.1:1/none` and dispatches. `migrate
  staging` fails and build, deploy and smoke are skipped. Staging still shows
  the previous SHA. Revert with a follow-up commit (no force-push). This
  proves the gating without a broken migration ever reaching `main` (which
  rule 6 would make permanent).
- `staging redirects http to https`: `curl -sI http://<STAGING_HOST>/` →
  301/308 to `https://` (needs "Always Use HTTPS", Human steps)
- `the spike's numbers and the hosting decision are in this spec`
- `ci` green on the head commit, branch up to date with `main` (merge rule)

Definition-of-done items that don't apply, and why: **authz 404 test** (no
user-owned resources; the spike route's 404-on-bad-token stands in for the
pattern while it exists), **keyboard/labels** (no new UI), **migration on a
copy of staging data** (F03 adds no migration; the deploy job applies the
existing ones to the empty Neon branch, which is the first real run).

## Human steps (owner)

Do these in order; the build session can do Scope 1–6, 10–11 and the
`ci`-side of Scope 7 before any of them. Never paste a secret value into a
chat, PR, issue or commit; secret *names* are fine.

**S02: Cloudflare**
1. Cloudflare account with the domain's zone **active** (nameservers moved).
   Tell the build session the staging hostname you want (default
   `staging.<your-domain>`).
2. SSL/TLS → Edge Certificates → **Always Use HTTPS: On** for the zone.
3. Account API Tokens → Create Token → template **Edit Cloudflare Workers**.
   Account resources: only this account. Zone resources: only this zone. Name
   it e.g. `tabletop-ci-deploy`.
4. GitHub → repo → Settings → Secrets and variables → Actions → New
   repository secret: **`CLOUDFLARE_API_TOKEN`** (the token) and
   **`CLOUDFLARE_ACCOUNT_ID`** (Workers & Pages overview, right side).

**S03: Neon**
5. Neon project on **Postgres 18**, region close to where you are. Create a
   branch named **`staging`** and a database `tabletop` on it. Use the
   project's owner role for now (Out of scope).
6. Connection details → branch `staging`, database `tabletop` → **connection
   pooling off** → copy the string (`postgresql://…?sslmode=require…`).
7. GitHub secret **`STAGING_DATABASE_URL`** = that string.
8. Cloudflare → Hyperdrive → Create configuration, name `tabletop-staging`,
   paste the **same direct** string. Give the build session the
   configuration's **ID** (not secret).

**Decision**
9. Workers plan: start on **Free** for the spike (Scope 9, step 3). After the
   first results, choose: subscribe to Workers Paid (US$5/month) and re-run,
   or go to a Node host.

**During the spike**
10. After the first dispatch deploy: Workers & Pages → `tabletop-staging` →
    Settings → Variables and Secrets → add **secret** `SPIKE_TOKEN` (a random
    value of 32+ characters, e.g. from `openssl rand -hex 32`, kept only on
    your machine). Run the commands in Scope 9 step 2 and paste the numbers.
11. After the spike: delete the `SPIKE_TOKEN` Worker secret.

If the first deploy fails on the custom domain with a permissions error, add
the custom domain once in the dashboard (Workers & Pages → `tabletop-staging`
→ Settings → Domains & Routes) and/or add zone **DNS: Edit** to the token. The
build session records which was needed.

## Steps for the build session

1. Postgres: `pnpm db:up` (pulls from the ECR mirror since PR #6). If the
   pull fails, use the apt Postgres fallback from F02's build steps (same
   `DATABASE_URL`).
2. Dependencies (Scope 1), `allowBuilds`, `wrangler.jsonc` with placeholders,
   Vite/TS changes, `pnpm cf-typegen`.
3. Tests first (Acceptance criteria), then `src/env.ts`, `worker-env.ts`,
   `health.ts`, the route, `start.ts`, `public/_headers`.
4. `pnpm typecheck && pnpm lint && pnpm test`, `pnpm build`, `pnpm build:spa`,
   and, where the browser is available, `pnpm e2e` / `pnpm e2e:spa` (cloud
   sessions may not download it; CI is then the check). Check headers and
   health by hand under `pnpm exec wrangler dev` too.
5. CI changes (Scope 7), README, staging Playwright config and spec.
6. Commit in small Conventional Commits, push, open PR `F03: Deploy staging`.
   Confirm `ci` is green.
7. Spike locally (Scope 9 step 1). Note which scrypt build is bundled.
8. **Blocked until Human steps 1–8:** fill the two placeholders, push, wait
   for `ci`, dispatch the workflow on the branch
   (`gh api -X POST repos/jacver/tabletop/actions/workflows/ci.yml/dispatches -f ref=chore/F03-deploy-staging`),
   confirm `deploy-staging` is green and the smoke tests pass.
9. Failing-migration canary (Process checks), then revert.
10. Spike on staging with the owner (Human steps 9–10), record results, write
    the decision, remove the spike code (Scope 9 step 5), push, dispatch again
    so staging matches the final head.
11. Update this spec (status, Spike results, Follow-ups) and the PR
    description with run URLs. Never merge; the merge rule applies.

## Spike results

### Local (build session, 2026-12-09)

`pnpm build`, then `pnpm exec wrangler dev` on the built output (workerd
1.20261201.1, 4 vCPU cloud container, Node 26.13.1), token from a gitignored
`.dev.vars`. 20 sequential requests per config, all 200. No token or a wrong
token → 404. Responses carry `Cache-Control: no-store` and
`X-Robots-Tag: noindex`. For comparison only: staging decides.

| Config | `inWorkerMs` min / median / p95 / max | client `time_total` min / median / p95 / max |
| --- | --- | --- |
| `default` (Better Auth: N=16384, r=16, p=1) | 63 / 70 / 85 / 101 ms | 69 / 77 / 97 / 111 ms |
| `owasp` (N=2^15, r=8, p=3) | 176 / 182.5 / 205 / 219 ms | 181 / 189 / 211 / 226 ms |

**Bundled scrypt:** `node:crypto`. The built `dist/server/assets/router-*.js`
has `import { randomBytes, scrypt } from "node:crypto"`, from
`@better-auth/utils@0.5.2`'s `dist/password.node.mjs` (picked by the
`workerd` export condition). `@noble/hashes` appears only in a comment, and
no pure-JS scrypt is bundled.

Both configs are well above the Free plan's 10 ms CPU even on this CPU
(default median about 7×, owasp about 18×), as the trial predicted.

### Staging

*Blocked until Human steps 1–10.* For each config (`default`, `owasp`)
and plan tried: min / median / p95 / max of `cpuTimeMs`, `wallTimeMs`,
client `time_total`; baseline 404 median; count of non-200s and their
outcomes; the 10-way concurrency result; the local `wrangler dev` numbers;
which scrypt implementation was bundled. Then: **Decision:** Workers Free /
Workers Paid / Node host, with the row of the decision rule it met.

## Risks

| Risk | Mitigation |
| --- | --- |
| Workers limits differ by plan and change (Free 10 ms CPU; Hyperdrive Free 100k queries/day, ~20 origin connections) | Verified today (above). The spike measures on the real plan. Staging traffic is tiny. Re-check limits when F04 plans auth. |
| Module-level state on Workers isn't reliable | No module-level pool, client, db or parsed env: a `pg.Client` per request, `getEnv()` per request. Review checks for `new Client`/`createDb`/`parseEnv` at module scope. |
| Mobile app (later) calls the server from another origin; server functions and the CSRF middleware assume same-origin | F03 adds nothing that assumes same-origin forever: the CSRF middleware takes an `origin` option, and the health route is plain HTTP. Follow-up for the mobile feature. |
| A migration breaks the running version | Rule in Scope 8 (expand/contract); migrations run before deploy and rollback doesn't revert them. |
| Workers setup breaks the SPA build (rule 3) | Plugin stays on in SPA mode (trial); `pnpm build:spa` and `pnpm e2e:spa` stay in `ci`. |
| Vite plugin v1 stops getting fixes now that v2 is `latest` | Pinned exact; v1 is what the current guides document. Follow-up to migrate once `cf` is 1.0 and has been out a few weeks. |
| Scrypt's 32 MiB per hash vs 128 MB per isolate | The 10-way concurrency run in the spike; `exceededMemory` there means Node host. |
| Spike token leaks or the route ships | 404 on a bad token, digest comparison, secret only in the Worker and the owner's shell, route and dependency removed before merge (review checks the final diff), Worker secret deleted. |
| Repository secrets are readable by any same-repo branch's workflow run | Solo private repo. The token is scoped to one account/zone and only Workers. Revisit with a collaborator or GitHub Pro (Environments with branch rules). |
| `deploy-staging` red on `main` while `ci` is green (the merge rule doesn't cover it) | README: fix staging first. The job has the SHA check and smoke tests, so red means really broken. |
| Pending deploys collapse under fast merges | Concurrency keeps the newest; staging always ends on the latest `main`. |
| `pnpm e2e` now needs Postgres (health test) | CI has it; README says so. |
| Committed `worker-configuration.d.ts` is large and drifts | Generated, ignored by Biome, CI fails on a diff. |
| Docker Hub rate limits in cloud sessions | Resolved by the ECR mirror (PR #6). If a session's network blocks the mirror's CloudFront layer host, use the apt Postgres fallback (F02). |
| `pg` with Neon's `sslmode=require` | `pg` 8.x treats it as `verify-full` and may print a deprecation notice in the migrate step; harmless. If the build sees a TLS error, record it and use Neon's string unchanged otherwise. |

## Follow-ups

- **`CLAUDE.md`** (in this feature's fix/merge session, as the session loop
  says): rule 5 names `src/server/worker-env.ts` as the one place that
  imports `cloudflare:workers`; new rule 9: migrations must be
  backwards-compatible with the deployed version (Scope 8); Commands table
  gains `pnpm cf-typegen` and `pnpm e2e:staging`; the Stack row
  "Hosting" gets the outcome of the spike.
- **F04** plans auth on the host the spike picks, and decides the hash
  parameters (Better Auth's default is below OWASP's minimum at the same
  memory; see Scope 9).
- **Vite plugin v2 / `cf`** migration (`npx cf migrate`) in a `chore/` branch
  once `cf` 1.0 is GA and v2 has been out a few weeks.
- **Mobile (Phase 5):** cross-origin calls need `createCsrfMiddleware({ origin })`
  or token auth plus CORS; nothing in F03 blocks that.
- **Production feature:** make `X-Robots-Tag` and `public/_headers`
  environment-specific; production domain; least-privilege database role for
  the app (and a dedicated Hyperdrive role, as Cloudflare recommends).
- **Cloud environment:** allow `tanstack.com`, `www.better-auth.com`,
  `neon.com`. Docker Hub 429s are resolved by the ECR mirror (PR #6); the
  build session's network still refused the mirror's CloudFront layer host,
  so allow that host too if `pnpm db:up` should work in cloud sessions.
- **Build deviations (build session, 2026-12-09):**
  1. `cf-typegen` is `wrangler types --env-file /dev/null`, not plain
     `wrangler types`. Wrangler adds every name in a local `.env` (or
     `.dev.vars`) to the generated `Env`, so with a developer's `.env` the
     output gained `DATABASE_URL` (and `SPIKE_TOKEN` with `.dev.vars`), and
     CI's `worker types match config` check would fail or pass depending on
     whose machine generated the file. `--env-file /dev/null` makes it depend
     on `wrangler.jsonc` only.
  2. `parseEnv(source: object)` instead of `Record<string, unknown>`. The
     generated Workers `Env` has no index signature, so `parseEnv(env)` didn't
     type-check. Zod reads `HYPERDRIVE.connectionString` straight off the
     binding object (checked under `wrangler dev`), so no mapping was needed
     in the bridge.
  3. An extra integration test, `health route returns 503 when no connection
     string is set`, covers Scope 5 item 4.
  4. `ci.yml`'s `deploy-staging` sets `STAGING_URL: https://<STAGING_HOST>`
     once at job level (used by the health poll and `pnpm e2e:staging`).
     Step 8 fills `<STAGING_HOST>` in **two** files, `wrangler.jsonc` and
     `ci.yml`, and `<HYPERDRIVE_ID>` in `wrangler.jsonc`.
  5. The spike route also answers 404 for an unknown `config` value.
  6. The PR is opened as a draft, because it carries the temporary spike
     code until Scope 9 step 5.
- **Vitest in workerd** (`@cloudflare/vitest-pool-workers`) if server code
  starts depending on Workers-only APIs beyond `env`.
