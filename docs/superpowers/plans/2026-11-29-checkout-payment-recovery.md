# Checkout Payment Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a one-day local demo where a React checkout recovers from a simulated provider timeout. The provider has already committed the charge. After recovery there is exactly one simulator charge and one confirmed order, proven in PostgreSQL by Playwright and CI.

**Architecture:** There are three Node/TypeScript processes: a Vite + React web app, a Fastify checkout API that owns schema `checkout`, and a separate Fastify simulated provider that owns schema `provider`. All three share one PostgreSQL 16 database running in Docker Compose. The server creates one idempotency key per order. Every Pay, resume and replay resends that key. The provider's unique key constraint returns the existing charge, and the checkout's unique confirmation constraint keeps one order confirmed.

**Tech Stack:** Node 22+, TypeScript, Fastify, node-postgres (`pg`) with plain SQL, Vite + React, Vitest (integration tests against real Postgres), `@playwright/test` (Chromium), `tsx`, `concurrently`, Docker Compose, GitHub Actions.

**Spec:** [docs/superpowers/specs/2026-11-29-checkout-payment-recovery-design.md](../specs/2026-11-29-checkout-payment-recovery-design.md)

## Global Constraints

- Synthetic data only. The order fixture is exactly `{ itemName: 'Synthetic Field Notebook', amountCents: 4250, currency: 'AUD' }`. Amounts are always integer cents.
- Money is shown with `Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' })` (A$42.50).
- Default timings: `PROVIDER_CLIENT_TIMEOUT_MS=2000`, `PROVIDER_TIMEOUT_DELAY_MS=8000`. The delay must be longer than the client timeout. Both are configurable.
- Ports (fixed for this repo): web 5273, API 3310, provider 3320, Postgres host port 55433. `DATABASE_URL=postgres://checkout:checkout@localhost:55433/checkout_recovery`.
- The checkout API never writes to schema `provider`. The provider never touches schema `checkout`. Each process has its own `pg.Pool`.
- No row lock is held across the provider HTTP call. Correctness rests on unique constraints.
- `GET /api/checkouts/:id` never calls the provider and never writes.
- Demo routes are on unless `DEMO_ROUTES=off`.
- The repo stays private. Work goes on branch `feat/checkout-recovery-demo` (cut from `design/checkout-recovery-spec`). Push only to `origin` (private). Ask the owner before merging any PR or watching CI with `gh run watch`.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. The PR body ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- On the owner's Windows machine Docker exists only in WSL. Database scripts fall back to `wsl docker compose`. Node runs on Windows.
- The README results table is filled only from a real green CI run, with a link to that run.

## Review Focus

1. **Unknown or malformed order ID in the URL** (`/checkout/nope`): the API returns 404 and the screen shows "Checkout not found" with a New checkout button, not a crash. Pinned in Task 3 (API) and Task 5 (UI).
2. **Provider process down (connection refused, not a timeout):** Pay returns `checking` with no charge. Once the provider is back, the next Pay creates exactly one charge and confirms. Pinned in Task 3.
3. **Double-clicking Pay:** one charge, one confirmation. Pinned in Task 5.
4. **Reloading during "Processing payment…"** (before the client timeout): the page loads into checking, resumes, and shows the confirmation with counts of 1 and 1. Pinned in Task 6.
5. **A client-supplied amount in the Pay request body:** ignored. The charge is always 4250 AUD from the fixture. Pinned in Task 3.

---

## File structure

```
compose.yaml                     Postgres 16 only, project name checkout-payment-recovery, port 55433
.env.example                     every variable from src/shared/config.ts with defaults
package.json                     scripts: db:up, db:reset, migrate, dev, start:api, start:provider, start:web,
                                 typecheck, test:int, test, verify, demo:record
tsconfig.json                    strict, ESNext modules, jsx react-jsx
vite.config.ts                   root src/web, port 5273, proxy /api -> http://localhost:3310
vitest.config.ts                 include tests/integration, fileParallelism true, testTimeout 20000
playwright.config.ts             tests/e2e, workers 1, webServer for provider, api and web
playwright.demo.config.ts        tests/demo, video on, slowMo, 1280x720
scripts/compose.mjs              runs `docker compose …` or falls back to `wsl docker compose …`
scripts/db-up.mjs                compose up -d, wait for Postgres, run migrations
scripts/migrate.ts               applies migrations/*.sql in order, tracked in public.schema_migrations
scripts/db-reset.ts              drops schemas checkout and provider, then migrates
scripts/record-demo.mjs          runs the demo config and copies the video to evidence/demo.webm
migrations/001_checkout.sql
migrations/002_provider.sql
src/shared/config.ts             loadConfig()
src/shared/db.ts                 createPool()
src/shared/fixture.ts            ORDER_FIXTURE
src/shared/types.ts              ChargeRequest, ChargeRow, CheckoutState, CheckoutView, Evidence
src/provider/charges.ts          createOrReplayCharge(), countChargesByReference()
src/provider/server.ts           buildProviderApp()
src/provider/main.ts
src/api/providerClient.ts        createProviderClient()
src/api/checkouts.ts             createCheckout(), getCheckout(), payCheckout()
src/api/demo.ts                  registerDemoRoutes()
src/api/server.ts                buildApiApp()
src/api/main.ts
src/web/index.html, main.tsx, App.tsx, CheckoutPage.tsx, DemoPanel.tsx, api.ts, money.ts, styles.css
tests/integration/helpers.ts     testPool(), startProvider(), rowCount()
tests/integration/schema.test.ts, provider.test.ts, checkout-api.test.ts, demo.test.ts
tests/e2e/db.ts                  chargeCount(), confirmationCount(), chargeIds(), confirmationChargeId()
tests/e2e/checkout.spec.ts, recovery.spec.ts
tests/demo/demo.spec.ts
.github/workflows/ci.yml
README.md
evidence/                        demo.webm, results notes
```

---

### Task 1: Project scaffold and database

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`, `.env.example`, `compose.yaml`, `vitest.config.ts`, `scripts/compose.mjs`, `scripts/db-up.mjs`, `scripts/migrate.ts`, `scripts/db-reset.ts`, `migrations/001_checkout.sql`, `migrations/002_provider.sql`, `src/shared/config.ts`, `src/shared/db.ts`, `src/shared/fixture.ts`, `src/shared/types.ts`
- Test: `tests/integration/helpers.ts`, `tests/integration/schema.test.ts`

**Interfaces:**
- Produces:
  - `loadConfig(env?: NodeJS.ProcessEnv): AppConfig` where `AppConfig = { databaseUrl: string; apiPort: number; providerPort: number; providerUrl: string; providerClientTimeoutMs: number; providerTimeoutDelayMs: number; demoRoutes: boolean }`. Defaults come from Global Constraints. `providerUrl` defaults to `http://localhost:3320`. `.env` is loaded with `process.loadEnvFile` when present.
  - `createPool(databaseUrl: string): pg.Pool`.
  - `ORDER_FIXTURE`.
  - Types in `src/shared/types.ts`:
    - `ChargeRequest = { idempotencyKey: string; amountCents: number; currency: string; reference: string }`
    - `ChargeRow = ChargeRequest & { id: string; createdAt: string }`
    - `CheckoutState = 'ready' | 'checking' | 'confirmed'`
    - `AttemptStatus = 'sent' | 'uncertain' | 'succeeded'`
    - `CheckoutView = { orderId: string; state: CheckoutState; itemName: string; amountCents: number; currency: string; confirmation: { providerChargeId: string; confirmedAt: string } | null }`
    - `Evidence = { orderId: string; simulatorCharges: number; confirmedOrders: number; attempt: { status: AttemptStatus; idempotencyKey: string } | null; timeoutNextCharge: boolean }`
  - Test helpers: `testPool(): pg.Pool` and `rowCount(pool, sql: string, params: unknown[]): Promise<number>`.
  - Schema, exactly as spec §5.2:
    - `checkout.orders`
    - `checkout.payment_attempts`: `order_id` unique, `idempotency_key uuid` unique, status check `('sent','uncertain','succeeded')`
    - `checkout.order_confirmations`: pk `order_id`, unique `payment_attempt_id`
    - `provider.charges`: pk `id text`, unique `idempotency_key`, `reference text not null`
  - Use `gen_random_uuid()` defaults for the uuid columns. Add the check `amount_cents > 0` on both amount columns.

- [ ] **Step 1:** Create the branch `git switch -c feat/checkout-recovery-demo`. Add `package.json` with the dependencies from Tech Stack, `tsconfig.json`, `.gitignore` (`node_modules`, `.env`, `test-results`, `playwright-report`, `dist`), `.env.example` and `compose.yaml` (`name: checkout-payment-recovery`, `postgres:16-alpine`, user, password and database from `DATABASE_URL`, `55433:5432`, healthcheck `pg_isready`). Run `npm install`.
- [ ] **Step 2:** Write `scripts/compose.mjs`. It forwards its arguments to `docker compose` when `docker version` succeeds. Otherwise, on win32, it runs `wsl docker compose` from the repo directory. It exits with the child's exit code. Write `scripts/db-up.mjs`: compose `up -d`, retry `select 1` for up to 30 s, then run migrations.
- [ ] **Step 3: Write the failing schema test** `tests/integration/schema.test.ts`:

```ts
it('enforces one payment attempt per order and one confirmation per order', async () => {
  const pool = testPool();
  const { rows: [o] } = await pool.query(
    `insert into checkout.orders (item_name, amount_cents, currency) values ('x', 4250, 'AUD') returning id`);
  await pool.query(`insert into checkout.payment_attempts (order_id, status) values ($1, 'sent')`, [o.id]);
  await expect(pool.query(`insert into checkout.payment_attempts (order_id, status) values ($1, 'sent')`, [o.id]))
    .rejects.toMatchObject({ code: '23505' });
});
it('enforces one provider charge per idempotency key', async () => { /* two inserts, same key -> 23505 */ });
it('rejects non-positive amounts', async () => { /* amount_cents 0 -> 23514 */ });
```

- [ ] **Step 4:** Run `npm run test:int -- tests/integration/schema.test.ts`. Expected: FAIL (relation `checkout.orders` does not exist, or the connection is refused).
- [ ] **Step 5:** Write the migrations and `scripts/migrate.ts` (apply each file once, in one transaction per file, recording its name in `public.schema_migrations`). Write `scripts/db-reset.ts`. Write `src/shared/*`.
- [ ] **Step 6:** Run `npm run db:up`, then `npm run test:int -- tests/integration/schema.test.ts`. Expected: PASS. This also confirms Windows Node reaches the Postgres port published from WSL. If it doesn't, stop and report; don't work around it silently.
- [ ] **Step 7:** Run `npm run typecheck`. Expected: no errors. Commit: `chore: scaffold project, Postgres compose and schema`.

---

### Task 2: Simulated provider

**Files:**
- Create: `src/provider/charges.ts`, `src/provider/server.ts`, `src/provider/main.ts`
- Test: `tests/integration/provider.test.ts`. Also add `startProvider(timeoutDelayMs: number): Promise<{ app: FastifyInstance; url: string; close(): Promise<void> }>` to `tests/integration/helpers.ts` (it listens on port 0).

**Interfaces:**
- Consumes: `ChargeRequest`, `ChargeRow`, `createPool`, `loadConfig`.
- Produces:
  - `createOrReplayCharge(pool: Pool, req: ChargeRequest): Promise<{ kind: 'created' | 'replayed' | 'mismatch'; charge: ChargeRow }>`. It uses `insert … on conflict (idempotency_key) do nothing returning *`, then selects the existing row. It returns `mismatch` if `amountCents`, `currency` or `reference` differ. Charge IDs are `ch_` + 24 hex characters.
  - `countChargesByReference(pool: Pool, reference: string): Promise<number>`.
  - `buildProviderApp(opts: { pool: Pool; timeoutDelayMs: number; logger?: boolean }): FastifyInstance` with these routes:
    - `POST /charges`: needs the `Idempotency-Key` header and a body of `{ amountCents, currency, reference }`. Returns 201 with `ChargeRow` when created, 200 when replayed, 422 `{ error: 'idempotency_key_reused' }` on a mismatch, and 400 when the header is missing or `amountCents` is not a positive integer.
    - `PUT /admin/mode` with body `{ timeoutNextCharge: boolean }`, returning `{ timeoutNextCharge }`.
    - `GET /admin/mode`, returning `{ timeoutNextCharge }`.
    - `GET /admin/charges/count?reference=`, returning `{ count: number }`.
  - Timeout mode is a closure variable. When it is armed and the result is `created`, clear the flag, log `delaying response`, and wait `timeoutDelayMs` before replying. `replayed` always replies at once. Log one line each for `charge committed` and `replay returned existing charge`.
  - `src/provider/main.ts` listens on `providerPort` with `providerTimeoutDelayMs`.

- [ ] **Step 1: Write the failing tests** in `tests/integration/provider.test.ts`. Use `app.inject`, a fresh `randomUUID()` key and reference per test, and `timeoutDelayMs: 400`:

```ts
it('creates a charge with 201', async () => {
  const res = await post(key, { amountCents: 4250, currency: 'AUD', reference });
  expect(res.statusCode).toBe(201);
  expect(res.json()).toMatchObject({ id: expect.stringMatching(/^ch_[0-9a-f]{24}$/), amountCents: 4250 });
});
it('replays the same key with 200 and the same id, without a second row', async () => {
  const a = await post(key, body); const b = await post(key, body);
  expect(b.statusCode).toBe(200); expect(b.json().id).toBe(a.json().id);
  expect(await countChargesByReference(pool, reference)).toBe(1);
});
it('stores one row when five same-key requests race', async () => {
  const results = await Promise.all(Array.from({ length: 5 }, () => post(key, body)));
  expect(new Set(results.map(r => r.json().id)).size).toBe(1);
  expect(await countChargesByReference(pool, reference)).toBe(1);
});
it('returns 422 when a key is reused with a different amount', async () => { /* 4250 then 100 -> 422 */ });
it('returns 400 without Idempotency-Key or with amountCents 0, 42.5 or "4250"', async () => {});
it('in timeout mode commits before replying and delays the reply', async () => {
  await arm(true);
  let settled = false; const pending = post(key, body).then(r => { settled = true; return r; });
  await vi.waitFor(async () => expect(await countChargesByReference(pool, reference)).toBe(1));
  expect(settled).toBe(false);
  expect((await pending).statusCode).toBe(201);
});
it('clears timeout mode after one new charge', async () => { /* arm, charge, GET /admin/mode -> false */ });
it('replays an existing key immediately while the first reply is delayed', async () => {
  /* arm; start A; wait for row; B with same key resolves 200 with A's id while A is still pending */
});
it('counts charges by reference via GET /admin/charges/count', async () => {});
```

- [ ] **Step 2:** Run `npm run test:int -- tests/integration/provider.test.ts`. Expected: FAIL (module `src/provider/server` not found).
- [ ] **Step 3:** Implement `src/provider/charges.ts`, `src/provider/server.ts` and `src/provider/main.ts` to the interfaces above. Add the `start:provider` script (`tsx src/provider/main.ts`).
- [ ] **Step 4:** Run `npm run test:int -- tests/integration/provider.test.ts`. Expected: PASS (9 tests).
- [ ] **Step 5:** Run `npm run typecheck`. Commit: `feat: simulated provider with idempotent charges and timeout mode`.

---

### Task 3: Checkout API with pay and resume

**Files:**
- Create: `src/api/providerClient.ts`, `src/api/checkouts.ts`, `src/api/server.ts`, `src/api/main.ts`
- Test: `tests/integration/checkout-api.test.ts`

**Interfaces:**
- Consumes: `buildProviderApp` (via `startProvider`), `ChargeRequest`, `CheckoutView`, `ORDER_FIXTURE`, `createPool`, `loadConfig`.
- Produces:
  - `ProviderOutcome = { kind: 'charged'; chargeId: string } | { kind: 'uncertain'; reason: 'timeout' | 'network' | 'server_error' } | { kind: 'rejected'; status: number }`.
  - `createProviderClient(opts: { baseUrl: string; timeoutMs: number }): ProviderClient`, where `ProviderClient = { createCharge(req: ChargeRequest): Promise<ProviderOutcome>; getMode(): Promise<boolean>; setMode(on: boolean): Promise<boolean>; countCharges(reference: string): Promise<number> }`.
    - `createCharge` uses `fetch` with `AbortSignal.timeout(timeoutMs)`.
    - An abort or timeout maps to `uncertain/timeout`, a connection error to `uncertain/network`, 5xx to `uncertain/server_error`, and other 4xx to `rejected`.
  - `createCheckout(pool: Pool): Promise<CheckoutView>`.
  - `getCheckout(pool: Pool, orderId: string): Promise<CheckoutView | null>`. Read-only. The state is worked out as in spec §5.3.
  - `payCheckout(pool: Pool, provider: ProviderClient, orderId: string): Promise<{ httpStatus: 200 | 202 | 502; view: CheckoutView } | null>`. The algorithm is spec §5.5:
    1. If already confirmed, return 200 without calling the provider.
    2. Get or create the attempt.
    3. `createCharge` with the attempt's key, the fixture amount and currency, and `reference = orderId`.
    4. On `charged`, in one transaction, set the attempt to `succeeded` and insert the confirmation `on conflict do nothing`.
    5. On `uncertain`, run `update … set status='uncertain' where id=$1 and status='sent'`.
    6. On `rejected`, leave the attempt and return 502.
    7. In every case, return the *re-read* view: 200 if it is now `confirmed`, otherwise 202 (or 502 on `rejected`).
  - `buildApiApp(opts: { pool: Pool; provider: ProviderClient; demoRoutes: boolean }): FastifyInstance` with these routes:
    - `POST /api/checkouts` → 201 `CheckoutView`
    - `GET /api/checkouts/:id` → 200 or 404 `{ error: 'not_found' }`
    - `POST /api/checkouts/:id/pay` → 200, 202, 502 or 404
    - A non-UUID `:id` returns 404 without querying.
    - The request body of `/pay` is ignored.
  - `src/api/main.ts` listens on `apiPort`.

- [ ] **Step 1: Write the failing tests** in `tests/integration/checkout-api.test.ts`. Use a real provider from `startProvider(1500)`, `createProviderClient({ baseUrl, timeoutMs: 300 })` and `app.inject`. The counts come from `rowCount` against `provider.charges where reference=$1` and `checkout.order_confirmations where order_id=$1`.

```ts
it('creates a ready checkout from the fixture', async () => {
  expect(view).toMatchObject({ state: 'ready', itemName: 'Synthetic Field Notebook', amountCents: 4250, currency: 'AUD', confirmation: null });
});
it('confirms on the normal path with one charge and one confirmation', async () => {
  const res = await pay(id);
  expect(res.statusCode).toBe(200); expect(res.json().state).toBe('confirmed');
  expect(await charges(id)).toBe(1); expect(await confirmations(id)).toBe(1);
  expect(res.json().confirmation.providerChargeId).toBe(await onlyChargeId(id));
});
it('returns 202 checking when the provider times out after committing', async () => {
  await provider.setMode(true);
  const res = await pay(id);
  expect(res.statusCode).toBe(202); expect(res.json().state).toBe('checking');
  expect(await charges(id)).toBe(1); expect(await confirmations(id)).toBe(0);
  expect(await attemptStatus(id)).toBe('uncertain');
});
it('recovers on a second pay with the same key and the original charge id', async () => {});
it('keeps one charge and one confirmation when five pays race while uncertain', async () => {});
it('does not downgrade a confirmed attempt when the first call times out late', async () => {
  /* arm; start A (times out at 300 ms); wait for the charge row; B -> 200 confirmed;
     await A -> 200 confirmed; attemptStatus 'succeeded'; counts 1/1 */
});
it('does not call the provider when the order is already confirmed', async () => {
  /* confirm; build a second app whose client points at http://127.0.0.1:1; pay -> 200 confirmed */
});
it('GET never changes the attempt', async () => { /* after timeout: GET twice -> checking, attemptStatus still 'uncertain' */ });
it('returns 404 for unknown and malformed ids on GET and pay', async () => { /* randomUUID(), 'not-a-uuid' */ });
it('treats an unreachable provider as uncertain and recovers once it is back', async () => {
  /* client at http://127.0.0.1:1 -> 202 checking, charges 0; then real client -> 200 confirmed, counts 1/1 */
});
it('charges the fixture amount even if the client sends one', async () => {
  /* pay with payload { amountCents: 1 } -> provider.charges.amount_cents = 4250 */
});
```

- [ ] **Step 2:** Run `npm run test:int -- tests/integration/checkout-api.test.ts`. Expected: FAIL (module `src/api/server` not found).
- [ ] **Step 3:** Implement `src/api/providerClient.ts`, `src/api/checkouts.ts`, `src/api/server.ts` and `src/api/main.ts` to the interfaces above. Add the `start:api` script.
- [ ] **Step 4:** Run `npm run test:int`. Expected: PASS (all integration files).
- [ ] **Step 5:** Run `npm run typecheck`. Commit: `feat: checkout API with idempotent pay and resume`.

---

### Task 4: Demo routes

**Files:**
- Create: `src/api/demo.ts`
- Modify: `src/api/server.ts` (call `registerDemoRoutes` when `demoRoutes`)
- Test: `tests/integration/demo.test.ts`

**Interfaces:**
- Consumes: `ProviderClient`, `Evidence`, `buildApiApp`.
- Produces: `registerDemoRoutes(app: FastifyInstance, opts: { pool: Pool; provider: ProviderClient }): void` with these routes:
  - `GET /api/demo/checkouts/:id/evidence` → `Evidence`, or 404. `simulatorCharges` comes from `provider.countCharges(orderId)`, `confirmedOrders` from `checkout.order_confirmations`, and `timeoutNextCharge` from `provider.getMode()`.
  - `PUT /api/demo/provider-mode` with body `{ timeoutNextCharge: boolean }` → `{ timeoutNextCharge }`. A non-boolean body returns 400.

- [ ] **Step 1: Write the failing tests:**

```ts
it('reports counts, attempt and provider mode for a checkout', async () => {
  /* new checkout -> { simulatorCharges: 0, confirmedOrders: 0, attempt: null, timeoutNextCharge: false };
     after pay -> 1, 1, attempt.status 'succeeded', idempotencyKey a uuid */
});
it('arms and disarms timeout mode through PUT /api/demo/provider-mode', async () => {});
it('shows the gap: 1 charge, 0 confirmed, attempt uncertain after a timeout', async () => {});
it('does not register demo routes when demoRoutes is false', async () => { /* 404 */ });
```

- [ ] **Step 2:** Run `npm run test:int -- tests/integration/demo.test.ts`. Expected: FAIL (404 on the evidence route).
- [ ] **Step 3:** Implement `registerDemoRoutes` and wire it into `buildApiApp`.
- [ ] **Step 4:** Run `npm run test:int`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: demo evidence and provider-mode routes`.

---

### Task 5: Checkout screen, demo panel and normal-path browser checks

**Files:**
- Create: `vite.config.ts`, `playwright.config.ts`, `src/web/index.html`, `src/web/main.tsx`, `src/web/App.tsx`, `src/web/CheckoutPage.tsx`, `src/web/DemoPanel.tsx`, `src/web/api.ts`, `src/web/money.ts`, `src/web/styles.css`, `tests/e2e/db.ts`
- Test: `tests/e2e/checkout.spec.ts`

**Interfaces:**
- Consumes: the HTTP routes from Tasks 3–4 and the `CheckoutView` and `Evidence` types.
- Produces (later tasks and the demo script select on these):
  - `data-testid` values:
    - `checkout-status`, with exact texts: `Ready to pay`, `Processing payment…`, `Checking payment status…`, `Order confirmed`, `Checkout not found`
    - `pay-button` (label `Pay A$42.50`)
    - `check-status-button` (label `Check payment status`, visible only in checking)
    - `confirmation-charge-id`
    - `demo-timeout-toggle` (checkbox, label `Provider accepts next charge, then times out`)
    - `evidence-charges`, `evidence-confirmed`, `evidence-attempt`
    - `new-checkout-button`
  - Routing without a router library:
    - `/` calls `POST /api/checkouts`, then `history.replaceState` to `/checkout/:id`.
    - `/checkout/:id` renders `CheckoutPage` and `DemoPanel`.
  - `formatCents(cents: number, currency: string): string` in `money.ts`.
  - `DemoPanel` polls evidence every 1000 ms. The checkbox reflects `timeoutNextCharge` from evidence, and toggling it calls `PUT /api/demo/provider-mode`. The panel heading reads `Demo panel`.
  - `tests/e2e/db.ts` exports `chargeCount(orderId)`, `confirmationCount(orderId)`, `chargeIds(orderId): Promise<string[]>` and `confirmationChargeId(orderId): Promise<string | null>`, using `pg` with `loadConfig().databaseUrl`.
  - `playwright.config.ts`:
    - `workers: 1` and `fullyParallel: false`, because provider timeout mode is global.
    - `baseURL http://localhost:5273`.
    - `webServer` entries for `npm run start:provider` (url `http://localhost:3320/admin/mode`), `npm run start:api` and `npm run start:web`, with `reuseExistingServer: !process.env.CI`.
    - `trace: 'retain-on-failure'`.
  - The `dev` script runs all three with `concurrently`.

- [ ] **Step 1: Write the failing e2e tests** in `tests/e2e/checkout.spec.ts`:

```ts
test('normal payment shows the confirmed order and records one charge and one order', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('checkout-status')).toHaveText('Ready to pay');
  const orderId = page.url().split('/checkout/')[1];
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed');
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(1);
  await expect(page.getByTestId('confirmation-charge-id')).toHaveText((await chargeIds(orderId))[0]);
  await expect(page.getByTestId('evidence-charges')).toHaveText('1');
  await expect(page.getByTestId('evidence-confirmed')).toHaveText('1');
});
test('double-clicking Pay still records one charge and one order', async ({ page }) => {});
test('an unknown checkout shows Checkout not found with a New checkout button', async ({ page }) => {
  /* /checkout/not-a-uuid and /checkout/<randomUUID> */
});
```

- [ ] **Step 2:** Run `npx playwright install chromium`, then `npm test -- tests/e2e/checkout.spec.ts`. Expected: FAIL (the web server can't start, or `checkout-status` is not found).
- [ ] **Step 3:** Implement the web app, Vite config and Playwright config to the interfaces above, with styling kept plain and readable. The demo panel sits beside the checkout card on wide screens and stacks below it on narrow ones.
- [ ] **Step 4:** Run `npm test -- tests/e2e/checkout.spec.ts`. Expected: PASS (3 tests).
- [ ] **Step 5:** Run `npm run typecheck`. Commit: `feat: checkout screen and demo panel with normal-path browser checks`.

---

### Task 6: Checking state, refresh recovery and recovery browser checks

**Files:**
- Modify: `src/web/CheckoutPage.tsx`
- Test: `tests/e2e/recovery.spec.ts`

**Interfaces:**
- Consumes: Task 5's test IDs and `tests/e2e/db.ts`.
- Produces this behaviour:
  - A 202 from Pay shows `Checking payment status…` and `check-status-button`.
  - On page load, if the state is `checking`, the page calls `POST /pay` exactly once to resume. A ref guards it against React StrictMode's double effect.
  - `check-status-button` calls `POST /pay` and is disabled while that request is outstanding.

- [ ] **Step 1: Write the failing e2e tests** in `tests/e2e/recovery.spec.ts`. Each test arms the timeout by clicking `demo-timeout-toggle`. Afterwards, make sure the toggle is off (disarm it via `PUT /api/demo/provider-mode` in `afterEach`).

```ts
test('timeout then refresh shows the original confirmation', async ({ page }) => {
  /* arm; Pay; expect status 'Checking payment status…';
     expect chargeCount 1 and confirmationCount 0 (the gap);
     const id = (await chargeIds(orderId))[0]; page.reload();
     expect 'Order confirmed', confirmation-charge-id === id, counts 1/1 */
});
test('Check status and replayed requests while uncertain keep one charge and one order', async ({ page, request }) => {
  /* arm; Pay; checking; Promise.all([click check-status-button,
     request.post(`/api/checkouts/${orderId}/pay`), request.post(...)]);
     every JSON response that is confirmed carries the same providerChargeId;
     'Order confirmed'; counts 1/1 */
});
test('a replay while the first call is in flight confirms without a second charge', async ({ page, request }) => {
  /* arm; click Pay; while 'Processing payment…', poll until chargeCount === 1, then request.post(pay) -> 200 confirmed;
     page ends on 'Order confirmed' (directly or after reload); counts 1/1 */
});
test('reloading during Processing payment recovers to the confirmation', async ({ page }) => {
  /* arm; click Pay; poll until chargeCount === 1; reload before the 2 s client timeout;
     'Order confirmed'; counts 1/1 */
});
```

- [ ] **Step 2:** Run `npm test -- tests/e2e/recovery.spec.ts`. Expected: FAIL. At least the refresh test should fail on the missing resume, or `check-status-button` should be missing.
- [ ] **Step 3:** Implement the checking state, resume on load and the Check status button.
- [ ] **Step 4:** Run `npm run verify` (typecheck + `test:int` + `test`). Expected: all PASS.
- [ ] **Step 5:** Commit: `feat: checking state with refresh and retry recovery`.

---

### Task 7: CI on the private repo

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: the scripts `migrate`, `typecheck`, `test:int` and `test`.
- Produces: a workflow named `CI` with a job `verify`. Later, the README links to a green run of this job.

- [ ] **Step 1:** Write `ci.yml`:
  - Runs on `push` and `pull_request` to `main` (spec §5.11). The PR run covers the feature branch. Uses `ubuntu-latest`.
  - Service `postgres:16-alpine`, with the user, password and database matching `DATABASE_URL`, mapped to `55433:5432`, with a health check.
  - Steps: `actions/setup-node` with Node 22 and npm cache, `npm ci`, `npm run migrate`, `npx playwright install --with-deps chromium`, `npm run typecheck`, `npm run test:int`, `npm test` (with `CI=true`).
  - Upload `playwright-report/` and `test-results/` with `actions/upload-artifact`, `if: always()`, `retention-days: 7`.
- [ ] **Step 2:** Run `npm run verify` locally. Expected: PASS. Commit: `ci: run integration and Playwright checks against Postgres`.
- [ ] **Step 3:** Push with `git push -u origin feat/checkout-recovery-demo`. Confirm the repo is still private: `gh repo view --json visibility` should show `PRIVATE`.
- [ ] **Step 4:** Open a PR to `main` with `gh pr create` (body ending with the Claude Code line). Bind it with the ccd_pr tools and read its CI status there. Ask the owner before running `gh run watch`.
- [ ] **Step 5:** If CI fails, read the run's logs, fix the cause, and push. Done when the `verify` job is green. Note the run URL for Task 8. Don't merge; that's the owner's call.

---

### Task 8: Demo recording, README and evidence

**Files:**
- Create: `playwright.demo.config.ts`, `tests/demo/demo.spec.ts`, `scripts/record-demo.mjs`, `evidence/demo.webm`, `evidence/README.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: Task 5's test IDs, and Task 7's green run URL and commit SHA.
- Produces: `npm run demo:record`, which writes `evidence/demo.webm` and is not part of `npm test`.

- [ ] **Step 1:** Write `playwright.demo.config.ts`: `testDir tests/demo`, the same `webServer` as the main config, `video: 'on'`, viewport 1280×720, `launchOptions.slowMo: 400`.
- [ ] **Step 2:** Write `tests/demo/demo.spec.ts`, paced with `page.waitForTimeout` to about 60 s in total:
  1. New checkout → Pay → confirmed, with the panel showing 1 and 1.
  2. New checkout → arm the toggle → Pay → checking, with the panel showing 1 charge and 0 confirmed for about 3 s.
  3. Reload → confirmed with the same charge ID, panel 1 and 1.

  Keep the browser assertions so the recording fails rather than showing a broken story. Write `scripts/record-demo.mjs`: run `playwright test -c playwright.demo.config.ts`, then copy the newest `*.webm` from `test-results/` to `evidence/demo.webm`.
- [ ] **Step 3:** Run `npm run demo:record`. Expected: PASS, and `evidence/demo.webm` exists, lasting roughly 50–70 s (check with `ffprobe` if available, otherwise the test's duration).
- [ ] **Step 4:** Rewrite `README.md`, in this order:
  1. Title and a two-sentence statement of what it proves.
  2. **Run it:** prerequisites (Node 22+, Docker Compose, or Docker in WSL on Windows), then `npm ci`, `npm run db:up`, `npx playwright install chromium`, `npm run dev` (open http://localhost:5273), `npm run verify`, `npm run demo:record`.
  3. **Results:** a table of every integration and Playwright scenario with Pass/Fail, taken from the green CI run, with the date, the commit SHA and the run URL.
  4. **How the timeout and recovery work:** a Mermaid sequence diagram per spec §5.10 and a few sentences on why resending the same key is safe, citing the unique constraints.
  5. **Demo:** a link to `evidence/demo.webm` and a 60-second walkthrough script for re-recording by hand.
  6. **Scope:** synthetic data, the local simulated provider, the non-goals, and the CV line: "Personal checkout reliability demonstration using a simulated payment provider."
  7. A note that the repo is private pending review.

  Delete the old placeholder text that described the repo as not yet built.
- [ ] **Step 5:** Commit: `docs: README with run steps, results, recovery explanation and demo`. Push and confirm CI is green on the new head. If the results table's commit differs from the green run, update the table to the latest green run.

---

## Done when

- `npm run verify` passes locally and the CI `verify` job is green on the PR head.
- The README shows run steps first, then a results table backed by a linked green CI run.
- `evidence/demo.webm` shows the timeout and recovery with counts of 1 and 1.
- The repo is still private and the PR is open, waiting for the owner's review.
