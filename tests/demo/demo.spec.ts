import { expect, test } from '@playwright/test';

const SETTLE = { timeout: 15_000 };

test.afterEach(async ({ request }) => {
  // Leave the provider with timeout mode off whatever happened.
  await request.put('/api/demo/provider-mode', { data: { timeoutNextCharge: false } });
});

test('demo: normal payment, then a provider timeout recovered by refresh', async ({ page }) => {
  const status = page.getByTestId('checkout-status');
  const charges = page.getByTestId('evidence-charges');
  const confirmed = page.getByTestId('evidence-confirmed');

  // 1. Normal path: one charge, one confirmed order.
  await page.goto('/');
  await expect(status).toHaveText('Ready to pay');
  await page.waitForTimeout(5000);
  await page.getByTestId('pay-button').click();
  await expect(status).toHaveText('Order confirmed', SETTLE);
  await expect(charges).toHaveText('1');
  await expect(confirmed).toHaveText('1');
  await page.waitForTimeout(9000);

  // 2. Timeout path: the provider charges, then the reply is lost.
  await page.getByTestId('new-checkout-button').click();
  await expect(status).toHaveText('Ready to pay');
  await page.waitForTimeout(3000);
  await page.getByTestId('demo-timeout-toggle').click();
  await page.waitForTimeout(4000);
  await page.getByTestId('pay-button').click();
  await expect(status).toHaveText('Processing payment…');
  await expect(status).toHaveText('Checking payment status…', SETTLE);
  await expect(charges).toHaveText('1', SETTLE);
  await expect(confirmed).toHaveText('0');
  const attempt = page.getByTestId('evidence-attempt');
  await expect(attempt).toHaveText(/^uncertain · key [0-9a-f]{8}…$/, SETTLE);
  const keyShown = (await attempt.textContent())!;
  await page.waitForTimeout(12000); // the gap: 1 charge, 0 confirmed

  // 3. Recovery: reload, the same key is replayed, the original charge confirms.
  await page.reload();
  await expect(status).toHaveText('Order confirmed', SETTLE);
  await expect(page.getByTestId('confirmation-charge-id')).not.toHaveText('');
  await expect(charges).toHaveText('1');
  await expect(confirmed).toHaveText('1');
  await expect(attempt).toHaveText(keyShown.replace('uncertain', 'succeeded')); // same key after refresh
  await page.waitForTimeout(18000);
});
