import type { CheckoutView, Evidence } from '../shared/types.ts';

export type PayResult = { status: number; view: CheckoutView | null };

export async function createCheckout(): Promise<CheckoutView> {
  const res = await fetch('/api/checkouts', { method: 'POST' });
  if (!res.ok) throw new Error(`create checkout failed: ${res.status}`);
  return res.json();
}

/** Returns null when the checkout does not exist. */
export async function getCheckout(id: string): Promise<CheckoutView | null> {
  const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`get checkout failed: ${res.status}`);
  return res.json();
}

/** The Pay request carries no body: the server decides the amount. */
export async function payCheckout(id: string): Promise<PayResult> {
  const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/pay`, { method: 'POST' });
  // Only these statuses carry a CheckoutView; any other body (400, 500, ...) is not one.
  const hasView = res.status === 200 || res.status === 202 || res.status === 502;
  const view = hasView ? ((await res.json().catch(() => null)) as CheckoutView | null) : null;
  return { status: res.status, view };
}

export async function getEvidence(id: string): Promise<Evidence | null> {
  const res = await fetch(`/api/demo/checkouts/${encodeURIComponent(id)}/evidence`);
  if (!res.ok) return null;
  return res.json();
}

export async function setTimeoutNextCharge(timeoutNextCharge: boolean): Promise<void> {
  const res = await fetch('/api/demo/provider-mode', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ timeoutNextCharge }),
  });
  if (!res.ok) throw new Error(`provider mode failed: ${res.status}`);
}
