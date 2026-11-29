# Checkout Payment Recovery: design

Date: 29 Nov 2026
Status: draft for owner review

## 1. Intent

This is a one-day personal portfolio demonstration for senior full-time software engineering roles, mainly in checkout, payments and product integrations. It shows that a checkout recovers when the payment provider accepts a charge but the checkout's call to the provider times out. The shopper ends up with exactly one charge and one confirmed order, and the repo proves both counts directly in the database.

On a CV it is described as: *a personal checkout reliability demonstration using a simulated payment provider.*

The person reading this repo is a hiring manager or senior engineer. They should be able to understand the failure in about a minute, watch it recover, and see the counts that prove it.

## 2. Goals, non-goals, anti-goals

**Goals** (the acceptance checks):

1. The normal path shows the confirmed order and records one simulator charge and one order confirmation.
2. In the forced-timeout path, the simulator commits the charge first. The browser shows a checking state. After a refresh, the shopper sees the original confirmation, with the same provider charge ID.
3. Pressing Pay again, or replaying the checkout request while the first result is uncertain, still leaves one simulator charge and one confirmed order. Playwright asserts the database rows and the browser result.
4. A reviewer can reproduce all of this from the README's setup and run commands.

Also delivered by the end of the day:

- An on-screen **demo panel** (the owner's decision) with a switch that forces the timeout and live counts of charges and confirmations for the current checkout.
- Playwright checks for goals 1–3.
- A short explanation of the timeout and the recovery in the README.
- A demo of about 60 seconds.
- Run instructions and the main result near the top of the README, plus a record of which scenarios actually passed.
- A GitHub Actions workflow that runs the Playwright checks against real PostgreSQL on every push to the private repo (the owner's decision, matching the sibling portfolio projects).

**Non-goals**

- Real payment providers, card entry, PCI, 3-D Secure or webhooks.
- Declines, refunds, partial captures, multiple currencies, carts or more than one product.
- Login or accounts.
- Background polling or automatic reconciliation jobs.
- Deployment or hosting. Local only.

**Anti-goals** (failure even if the demo technically works)

- Any path that can produce a second simulator charge for the same checkout.
- Tests that check only what the browser shows without asserting database counts.
- README claims that a recorded test run doesn't back up.
- Real personal or payment data, or a real provider.
- Making the repository public. It stays private pending the owner's review.
- Scope growing past one working day.

## 3. Constraints

- Stack (fixed for this project): React + TypeScript web app; Node.js + TypeScript checkout API and simulated provider; PostgreSQL; Playwright.
- Amounts are integer cents. One currency: **AUD** (my call). One order fixture: a single synthetic item, for example "Synthetic Field Notebook", 4,250 cents.
- Synthetic data only. Local setup only.
- The provider's acceptance and the checkout's acknowledgement are separate committed operations, so the gap between them can be reproduced.
- The owner's machine is Windows with Docker Engine in WSL Ubuntu, which other projects share. Sibling projects run PostgreSQL via Docker Compose. Node 24 is installed on Windows.

## 4. Approaches considered

All three share the same foundation: the server creates the payment key once per checkout and stores it, and unique constraints guard the charge and the confirmation. They differ in how a checkout in the "checking" state finds out what happened.

| Approach | How it recovers | Trade-off |
|---|---|---|
| **A. Resend the same key** (chosen) | Refresh or Pay again resends the original charge request with the same idempotency key. The simulator returns the existing charge instead of creating a new one (Stripe's model). | One code path covers "provider got it" and "provider never got it". Smallest option that passes every check. |
| B. Ask the provider | A refresh asks the simulator whether a charge exists for the key. | Reads never charge, but "not found" is ambiguous while the first request may still be in flight, so it needs waiting or a retry anyway. |
| C. Both | Ask on refresh, resend on Pay. | Most realistic, but twice the recovery code for a one-day build. |

**The owner picked A.**

## 5. Design

### 5.1 Pieces

```
 browser ──▶ web (Vite + React, :5173) ──proxy /api──▶ checkout API (:3000) ──HTTP──▶ simulated provider (:4000)
                                                            │                                 │
                                                            ▼                                 ▼
                                                   PostgreSQL schema `checkout`      PostgreSQL schema `provider`
```

- **Web:** one checkout screen at `/checkout/:orderId`. Visiting `/` creates a new checkout and redirects to it.
- **Checkout API:** a Node process. It owns the `checkout` schema and calls the provider over HTTP with a client timeout.
- **Simulated provider:** a separate Node process. It owns the `provider` schema and has its own connection pool and transactions. The checkout API never writes to it.
- **PostgreSQL:** one database in Docker Compose with two schemas. In production these would be separate databases. Separate schemas, pools and processes keep the two commits independent, which is what the demo needs (my call, to keep setup to one container).

### 5.2 Data (my call on exact columns)

`checkout` schema:

- `orders`: `id uuid pk`, `item_name text`, `amount_cents integer check (amount_cents > 0)`, `currency char(3)`, `created_at`.
- `payment_attempts`: `id uuid pk`, `order_id uuid unique references orders`, `idempotency_key uuid unique`, `status text check (status in ('sent','uncertain','succeeded'))`, `provider_charge_id text null`, `created_at`, `updated_at`. The unique `order_id` means one attempt, and so one key, per checkout.
- `order_confirmations`: `order_id uuid pk references orders`, `payment_attempt_id uuid unique references payment_attempts`, `provider_charge_id text not null`, `confirmed_at`. The primary key on `order_id` means one confirmation per checkout.

`provider` schema:

- `charges`: `id text pk` (for example `ch_` + random), `idempotency_key text unique`, `reference text not null` (the checkout's order ID, sent as metadata), `amount_cents integer`, `currency char(3)`, `created_at`.

The evidence counts use `reference`, not the key. That way a bug that generated a second key for the same checkout would still show up as two charges.

### 5.3 Checkout states

```
ready ──Pay──▶ paying ──provider replies──▶ confirmed
                  │
                  └─client timeout──▶ checking ──refresh or Pay again──▶ confirmed
```

The API works out the state the screen sees:

- `confirmed` when an `order_confirmations` row exists.
- `checking` when a payment attempt exists but no confirmation does.
- `ready` otherwise.

`paying` exists only in the browser, while the Pay request is outstanding.

### 5.4 Keeping the order ID and payment key across a refresh

- The order ID is in the URL.
- The payment key is created by the server on the first Pay for that order (`insert … on conflict (order_id) do nothing`, then select) and stored in `payment_attempts`. The browser never holds it.
- A refresh, a second Pay or a replayed request always loads the same attempt, so the same key is sent to the provider every time.

### 5.5 Pay / resume flow (`POST /api/checkouts/:id/pay`)

1. Load the order. If it is already confirmed, return the confirmation. Nothing is sent to the provider.
2. Get or create the payment attempt (see 5.4).
3. Send `POST /charges` to the provider with an `Idempotency-Key` header, the amount, the currency and `reference = orderId`. Use a client timeout of `PROVIDER_CLIENT_TIMEOUT_MS`, 2000 ms by default.
4. **Provider replies:** in one transaction, set the attempt to `succeeded` with the charge ID and insert the confirmation `on conflict do nothing`. Return `confirmed` with the confirmation.
5. **Timeout or network error:** `update payment_attempts set status = 'uncertain' where id = $1 and status = 'sent'`. The `where status = 'sent'` means a late timeout never downgrades an attempt that a concurrent request has already confirmed. Return HTTP 202 with state `checking`.

No row lock is held across the provider call. Correctness rests on the unique constraints at both ends. Concurrent Pay requests all send the same key, the provider returns the same charge to each, and only one confirmation insert wins.

`GET /api/checkouts/:id` only reads. It returns the state, the order (amount in cents and currency) and the confirmation if there is one.

**Refresh recovery:** when the screen loads and the state is `checking`, it calls `POST /pay` once to resume. That resends the same key and the screen moves to `confirmed`. Keeping GET read-only answers the obvious reviewer question about side effects on a read. In the `checking` state the screen also shows a "Check payment status" button that calls the same endpoint.

### 5.6 Simulated provider

- `POST /charges`:
  - Insert the charge `on conflict (idempotency_key) do nothing returning *`. If nothing comes back, select the existing row and return it with HTTP 200, without any delay.
  - If the existing row's amount, currency or reference differ from the request, return HTTP 422 (key reused with different parameters, like Stripe).
- **Timeout mode** is a one-shot flag held in the provider's memory. When it is armed, the next *new* charge is inserted and committed, then the response waits `PROVIDER_TIMEOUT_DELAY_MS` (8000 ms by default, and it must be longer than the client timeout) before replying. The flag is cleared once that charge is committed. Replays of an existing key always reply at once.
- Admin endpoints for the demo and tests:
  - `PUT /admin/mode {"timeoutNextCharge": true|false}`
  - `GET /admin/charges/count?reference=<orderId>`
- It logs one line per event (`charge committed`, `delaying response`, `replay returned existing charge`), so the gap also shows in the terminal.

### 5.7 Checkout screen and demo panel

Rough layout:

```
┌───────────────────────────────────────────────┐  ┌─ Demo panel ─────────────────────────────┐
│ Checkout · order 3f2c…                         │  │ [x] Provider accepts next charge,        │
│ Synthetic Field Notebook          A$42.50      │  │     then times out                       │
│                                                │  │ Simulator charges (this order):   1      │
│ [ Pay A$42.50 ]                                │  │ Confirmed orders (this order):    0      │
│                                                │  │ Payment attempt: uncertain · key 9b1e…   │
│ ⟳ Checking payment status… [Check status]      │  │ [ New checkout ]                         │
│ ✓ Order confirmed · charge ch_…                │  └──────────────────────────────────────────┘
└───────────────────────────────────────────────┘
```

- The checkout card shows `ready`, `paying`, `checking` or `confirmed`. Pay is disabled while a request is outstanding.
- The demo panel calls `GET /api/demo/checkouts/:id/evidence` about once a second and `PUT /api/demo/provider-mode`. The API forwards these to the provider's admin endpoints and reads its own confirmation count. Demo routes are on unless `DEMO_ROUTES=off`.
- The panel is visibly labelled "Demo panel". The screen is deliberately a demo, not a shop page (owner's decision).
- Money is formatted from integer cents with `Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' })`.

### 5.8 Verification (Playwright)

Each test creates its own checkout through the UI, so no database reset is needed between tests. The tests assert in the browser and also query PostgreSQL directly with `pg`:

- `select count(*) from provider.charges where reference = $orderId`
- `select count(*) from checkout.order_confirmations where order_id = $orderId`

1. **Normal path:** Pay → "Order confirmed" is shown. Counts are 1 and 1, and the confirmation's charge ID equals the simulator charge's ID.
2. **Timeout then refresh:**
   - Arm timeout mode and press Pay. The checking state is shown.
   - Assert the gap: charges 1, confirmations 0.
   - Reload the page. "Order confirmed" is shown with the same charge ID. Counts are 1 and 1.
3. **Retry while uncertain:**
   - Arm timeout mode and press Pay. The checking state is shown.
   - Fire two extra `POST /api/checkouts/:id/pay` requests through Playwright's `request` fixture at the same time as pressing "Check status".
   - Result: confirmed on screen, counts 1 and 1, and every response carries the same charge ID.
4. **Replay while the first call is still in flight:**
   - Arm timeout mode, press Pay, and within the 2 s window send a parallel `POST /pay`.
   - The parallel request gets the existing charge and confirms. The first request's late timeout does not downgrade the attempt.
   - Counts are 1 and 1, and a reload still shows confirmed.

Playwright's `webServer` starts the API, the provider and the web app. PostgreSQL must already be running (`docker compose up -d`). A test run writes its results to `evidence/`.

### 5.9 Local setup and repo shape (my call)

- A single npm package with `src/web`, `src/api`, `src/provider` and `src/shared` (the order fixture and types), `migrations/*.sql` run by a small script, `tests/e2e`, and `evidence/`.
- Libraries:
  - Fastify for both Node services
  - node-postgres with plain SQL
  - Vite + React
  - `tsx` to run TypeScript
  - `concurrently` for `npm run dev`
  - `@playwright/test` with Chromium
- `compose.yaml` has PostgreSQL 16 only, on a non-default host port so it doesn't clash with the other projects sharing WSL Docker. Node runs on the host.
- On the owner's machine Docker exists only inside WSL, not on the Windows PATH. `npm run db:up` therefore calls `docker compose` directly when it is available and falls back to `wsl docker compose` on Windows, as the sibling projects do. Plain `docker compose` keeps working for a Linux or Docker Desktop reviewer. An early build step confirms that Windows Node can reach the Postgres port published from WSL (my call).
- Scripts:
  - `npm run db:up` (compose up + migrate)
  - `npm run dev`
  - `npm test` (Playwright)
  - `npm run demo:record` (see 5.10)
  - `npm run db:reset`
- Configuration goes in `.env.example`: database URL, ports, `PROVIDER_CLIENT_TIMEOUT_MS` and `PROVIDER_TIMEOUT_DELAY_MS`.

### 5.10 End-of-day evidence

- **README, top section:** what it proves in two sentences, setup and run commands, and a results table listing each Playwright scenario with pass or fail, the date, the commit and a link to the CI run it came from. The table is filled only from an actual green CI run, and a local run is noted separately if it differs.
- **README, "How the timeout and recovery work":** a Mermaid sequence diagram (browser → API → provider: commit, delay, client timeout, 202 checking, refresh, replay same key, existing charge, confirmation) and a few sentences on why resending the same key is safe.
- **60-second demo:** a separate Playwright script (`tests/demo/demo.spec.ts`, not part of `npm test`) that runs the timeout story slowly enough to follow, with Playwright video recording turned on. The video goes to `evidence/`. It shows: normal pay → confirmed with 1/1; arm the timeout → Pay → checking with 1/0 → refresh → confirmed with 1/1. The README includes a matching short walkthrough script, so the owner can re-record it by hand with narration if they want.
- The repository stays private.

### 5.11 CI (owner's decision)

- `.github/workflows/ci.yml` runs on pushes and pull requests to `main`, on `ubuntu-latest`.
- Steps:
  - PostgreSQL 16 as a service container
  - set up Node 22 or newer
  - `npm ci`
  - run migrations
  - install Chromium for Playwright
  - type-check
  - `npm test` (Playwright starts the three servers through `webServer`)
- Uploads the Playwright HTML report and test results as artifacts, kept for a short time.
- CI does not run the demo recording. The video is recorded locally with `npm run demo:record` and committed to `evidence/`.
- The repo stays private. Work goes on a branch, is pushed to the private remote, and merges to `main` through a pull request once CI is green. Nothing is made public.

## 6. Left to the builder

- Exact component and file breakdown, styling, and copy beyond the states named above.
- The migration runner implementation and the ID formats.
- Whether to add a small integration test for concurrent same-key inserts at the provider, alongside the Playwright checks.
- Video format and length tuning, as long as it's about 60 seconds.
- The specific host port numbers.
