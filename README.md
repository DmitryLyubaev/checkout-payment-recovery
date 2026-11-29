# Checkout Payment Recovery

A React checkout that survives a payment provider timeout: the provider charges the card, the reply is lost, and the customer still ends up with exactly one charge and one confirmed order. It is proved end to end with a simulated provider, a real PostgreSQL database, 33 integration tests and 8 Playwright browser tests.

[Watch the 60-second demo](evidence/demo.webm): the timeout, the 1 charge / 0 confirmed gap, then recovery to 1 and 1.

Stack: React, TypeScript, Node.js (Fastify), PostgreSQL, Playwright, Vitest.

## Run it

Prerequisites: Node 22+, and Docker Compose (or Docker inside WSL on Windows; the scripts fall back to `wsl docker compose`).

```bash
npm ci
npm run db:up                    # Postgres 16 on port 55433, then migrations
npx playwright install chromium
npm run dev                      # provider :3320, API :3310, web :5273 -> open http://localhost:5273
npm run verify                   # typecheck + integration tests + Playwright
npm run demo:record              # re-record evidence/demo.webm (not part of npm test)
```

Free ports needed: 5273, 3310, 3320, 55433. Settings and defaults are in `.env.example`.

## Results

<!-- RESULTS: filled from green CI run -->
TODO: Pass/Fail, date, commit SHA and CI run URL are added from the first green CI run. Nothing below has been filled yet.

| Scenario | Result |
| --- | --- |
| **Integration (Vitest)** | |
| schema: enforces one payment attempt per order and one confirmation per order | TODO |
| schema: enforces one provider charge per idempotency key | TODO |
| schema: rejects non-positive amounts | TODO |
| simulated provider: creates a charge with 201 | TODO |
| simulated provider: replays the same key with 200 and the same id, without a second row | TODO |
| simulated provider: stores one row when five same-key requests race | TODO |
| simulated provider: returns 422 when a key is reused with a different amount | TODO |
| simulated provider: returns 400 without Idempotency-Key or with amountCents 0, 42.5 or "4250" | TODO |
| simulated provider: in timeout mode commits before replying and delays the reply | TODO |
| simulated provider: clears timeout mode after one new charge | TODO |
| simulated provider: replays an existing key immediately while the first reply is delayed | TODO |
| simulated provider: counts charges by reference via GET /admin/charges/count | TODO |
| checkout API: creates a ready checkout from the fixture | TODO |
| checkout API: confirms on the normal path with one charge and one confirmation | TODO |
| checkout API: returns 202 checking when the provider times out after committing | TODO |
| checkout API: recovers on a second pay with the same key and the original charge id | TODO |
| checkout API: keeps one charge and one confirmation when five pays race while uncertain | TODO |
| checkout API: keeps one charge and one confirmation when five first pays race | TODO |
| checkout API: does not downgrade a confirmed attempt when the first call times out late | TODO |
| checkout API: does not call the provider when the order is already confirmed | TODO |
| checkout API: ignores the pay body even when it is empty JSON, invalid JSON or an unknown type | TODO |
| checkout API: GET never changes the attempt | TODO |
| checkout API: returns 404 for unknown and malformed ids on GET and pay | TODO |
| checkout API: treats an unreachable provider as uncertain and recovers once it is back | TODO |
| checkout API: charges the fixture amount even if the client sends one | TODO |
| demo routes: reports counts, attempt and provider mode for a checkout | TODO |
| demo routes: returns 404 for unknown and malformed ids | TODO |
| demo routes: arms and disarms timeout mode through PUT /api/demo/provider-mode | TODO |
| demo routes: rejects a non-boolean provider-mode body with 400 | TODO |
| demo routes: shows the gap: 1 charge, 0 confirmed, attempt uncertain after a timeout | TODO |
| demo routes: does not register demo routes when demoRoutes is false | TODO |
| demo routes: keeps the database facts and nulls the provider facts when the provider is down | TODO |
| demo routes: returns nulls and 502 within a bounded time when the provider hangs | TODO |
| **Browser (Playwright)** | |
| normal payment shows the confirmed order and records one charge and one order | TODO |
| double-clicking Pay still records one charge and one order | TODO |
| an unknown checkout shows Checkout not found with a New checkout button | TODO |
| a failed Pay response keeps the checkout intact and shows an error | TODO |
| timeout then refresh shows the original confirmation | TODO |
| Check status and replayed requests while uncertain keep one charge and one order | TODO |
| a replay while the first call is in flight confirms without a second charge | TODO |
| reloading during Processing payment recovers to the confirmation | TODO |

## How the timeout and recovery work

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as Checkout API
    participant P as Simulated provider
    B->>A: POST /pay
    A->>A: insert payment_attempt (status sent), key K
    A->>P: POST /charges (Idempotency-Key K)
    P->>P: insert charge, commit
    Note over P: timeout mode: reply delayed 8 s
    Note over A: client timeout 2 s
    A->>A: update attempt to uncertain where status = sent
    A-->>B: 202 checking (1 charge, 0 confirmed)
    B->>B: refresh
    B->>A: POST /pay (resume)
    A->>P: POST /charges (same key K)
    P-->>A: 200 existing charge, no new row
    A->>A: mark attempt succeeded, insert order_confirmation
    A-->>B: 200 confirmed (same charge id)
```

Resending the same key is safe because the database, not application code, decides who wins:

- `checkout.payment_attempts.order_id` is `unique` and `payment_attempts.idempotency_key` is `unique` (`migrations/001_checkout.sql`). Pay inserts the attempt with `on conflict (order_id) do nothing`, so every concurrent or repeated Pay for an order reads back the same key.
- `provider.charges.idempotency_key` is `unique` (`migrations/002_provider.sql`). The provider inserts with `on conflict (idempotency_key) do nothing`. A conflict replays the stored charge (200) instead of creating another, and a key reused with a different amount, currency or reference is refused with 422.
- `checkout.order_confirmations` has `order_id` as primary key and `payment_attempt_id` `unique`, and is written with `on conflict do nothing`, so at most one confirmation exists per order.
- The late-timeout update is `... where id = $1 and status = 'sent'`, so a slow request that times out cannot downgrade an attempt another request has already confirmed.
- No row lock is held across the provider call, and `GET /api/checkouts/:id` never calls the provider and never writes.

The browser reaches `checking` from a 202 reply. Reloading while checking resumes by replaying the same Pay request, which converges on the original charge.

## Demo

[evidence/demo.webm](evidence/demo.webm): about 60 s, Chromium at 1280x720, recorded by `npm run demo:record`.

To re-record by hand (about 60 s, with `npm run dev` running):

1. 0:00 Open http://localhost:5273. A checkout for A$42.50 appears. Click Pay. It shows "Order confirmed" and the panel shows 1 charge, 1 confirmed.
2. 0:15 Click New checkout. Switch on the timeout toggle in the demo panel.
3. 0:25 Click Pay. "Processing payment…" shows for about 2 s, then "Checking payment status…". Point at the panel: 1 charge, 0 confirmed, attempt `uncertain`. Stay here for a few seconds.
4. 0:40 Refresh the page. It resumes and shows "Order confirmed" with the same charge ID, and the panel is back to 1 charge, 1 confirmed.
5. 0:50 Say the point: the money moved once and the order confirmed once, because the retry reused the same idempotency key.

## Scope

- Synthetic data only: one fixed order, "Synthetic Field Notebook", A$42.50 (4250 cents, AUD). No real payment details are used or stored.
- The payment provider is a local simulator with its own database schema. No real provider is contacted.
- Non-goals: authentication, carts, multiple items, refunds, webhooks, background reconciliation, production deployment.

CV line: "Personal checkout reliability demonstration using a simulated payment provider."

This repository is private pending review.
