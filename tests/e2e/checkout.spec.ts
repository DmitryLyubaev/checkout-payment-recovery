import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { chargeCount, chargeIds, confirmationCount } from './db.ts';

test('normal payment shows the confirmed order and records one charge and one order', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('checkout-status')).toHaveText('Ready to pay');
  await expect(page.getByTestId('pay-button')).toHaveText('Pay A$42.50');
  const orderId = page.url().split('/checkout/')[1];
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed');
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(1);
  await expect(page.getByTestId('confirmation-charge-id')).toHaveText((await chargeIds(orderId))[0]);
  await expect(page.getByTestId('evidence-charges')).toHaveText('1');
  await expect(page.getByTestId('evidence-confirmed')).toHaveText('1');
});

test('double-clicking Pay still records one charge and one order', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('checkout-status')).toHaveText('Ready to pay');
  const orderId = page.url().split('/checkout/')[1];
  await page.getByTestId('pay-button').dblclick();
  await expect(page.getByTestId('checkout-status')).toHaveText('Order confirmed');
  expect(await chargeCount(orderId)).toBe(1);
  expect(await confirmationCount(orderId)).toBe(1);
  await expect(page.getByTestId('evidence-charges')).toHaveText('1');
  await expect(page.getByTestId('evidence-confirmed')).toHaveText('1');
});

test('an unknown checkout shows Checkout not found with a New checkout button', async ({ page }) => {
  for (const path of ['/checkout/not-a-uuid', `/checkout/${randomUUID()}`]) {
    await page.goto(path);
    await expect(page.getByTestId('checkout-status')).toHaveText('Checkout not found');
    await expect(page.getByTestId('new-checkout-button')).toBeVisible();
  }
  await page.getByTestId('new-checkout-button').click();
  await expect(page.getByTestId('checkout-status')).toHaveText('Ready to pay');
  expect(page.url()).toMatch(/\/checkout\/[0-9a-f-]{36}$/);
});

test('a failed Pay response keeps the checkout intact and shows an error', async ({ page }) => {
  await page.route('**/api/checkouts/*/pay', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) }),
  );
  await page.goto('/');
  await expect(page.getByTestId('checkout-status')).toHaveText('Ready to pay');
  await page.getByTestId('pay-button').click();
  await expect(page.getByText('Something went wrong. You can try again.')).toBeVisible();
  await expect(page.getByTestId('checkout-status')).toHaveText('Ready to pay');
  await expect(page.getByTestId('pay-button')).toHaveText('Pay A$42.50');
  await expect(page.getByText('A$42.50').first()).toBeVisible();
  expect(page.url().split('/checkout/')[1]).toBeTruthy();
});
