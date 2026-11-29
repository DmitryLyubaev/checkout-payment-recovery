import { expect, test } from '@playwright/test';
import { attemptStatus, chargeCount, chargeIds, confirmationCount } from './db.ts';

const SETTLE = { timeout: 15_000 };

test.afterEach(async ({ request }) => {
  // The timeout toggle is global provider state: always leave it off.
  await request.put('/api/demo/provider-mode', { data: { timeoutNextCharge: false } });
});

async function startArmedCheckout(page: import('@playwright/test').Page): Promise<string> {
  await page.goto('/');
  await expect(page.getByTestId('checkout-status')).toHaveText('Ready to pay');
  const orderId = page.url().split('/checkout/')[1];
  await page.getByTestId('demo-timeout-toggle').click();
  return orderId;
}

test('timeout then refresh shows the original confirmation', async ({ page }) => {
  const orderId = await startArmedCheckout(page);
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('checkout-status')).toHaveText('Checking payment status…', SETTLE);
  // The gap: the provider charged, the checkout has not confirmed.
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(0);
  const id = (await chargeIds(orderId))[0];

  await page.reload();
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed', SETTLE);
  await expect(page.getByTestId('confirmation-charge-id')).toHaveText(id);
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(1);
  await expect(page.getByTestId('evidence-charges')).toHaveText('1');
  await expect(page.getByTestId('evidence-confirmed')).toHaveText('1');
});

test('Check status and replayed requests while uncertain keep one charge and one order', async ({ page, request }) => {
  const orderId = await startArmedCheckout(page);
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('checkout-status')).toHaveText('Checking payment status…', SETTLE);
  const id = (await chargeIds(orderId))[0];

  const [, r1, r2] = await Promise.all([
    page.getByTestId('check-status-button').click(),
    request.post(`/api/checkouts/${orderId}/pay`),
    request.post(`/api/checkouts/${orderId}/pay`),
  ]);
  for (const res of [r1, r2]) {
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.state).toBe('confirmed');
    expect(body.confirmation.providerChargeId).toBe(id);
  }
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed', SETTLE);
  await expect(page.getByTestId('confirmation-charge-id')).toHaveText(id);
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(1);
});

test('a replay while the first call is in flight confirms without a second charge', async ({ page, request }) => {
  const orderId = await startArmedCheckout(page);
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('checkout-status')).toHaveText('Processing payment…');
  await expect.poll(() => chargeCount(orderId), SETTLE).toBe(1);
  const id = (await chargeIds(orderId))[0];

  const res = await request.post(`/api/checkouts/${orderId}/pay`);
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.state).toBe('confirmed');
  expect(body.confirmation.providerChargeId).toBe(id);

  // The browser's own call settles after the replay; it re-reads the view, which is already
  // confirmed, so it returns 200 and the page shows the confirmation without a reload.
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed', SETTLE);
  expect(await attemptStatus(orderId)).toBe('succeeded');
  await page.reload();
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed', SETTLE);
  await expect(page.getByTestId('confirmation-charge-id')).toHaveText(id);
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(1);
});

test('reloading during Processing payment recovers to the confirmation', async ({ page }) => {
  const orderId = await startArmedCheckout(page);
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('checkout-status')).toHaveText('Processing payment…');
  await expect.poll(() => chargeCount(orderId), SETTLE).toBe(1);
  await expect(page.getByTestId('checkout-status')).toHaveText('Processing payment…');
  await page.reload(); // before the 2 s client timeout elapses
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed', SETTLE);
  await expect(page.getByTestId('confirmation-charge-id')).toHaveText((await chargeIds(orderId))[0]);
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(1);
});
