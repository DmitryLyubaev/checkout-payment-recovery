import { useEffect, useState } from 'react';
import type { Evidence } from '../shared/types.ts';
import { getEvidence, setTimeoutNextCharge } from './api.ts';

const POLL_MS = 1000;

function show(value: number | string | null | undefined): string {
  return value === null || value === undefined ? 'unavailable' : String(value);
}

export function DemoPanel({ orderId, onNewCheckout }: { orderId: string; onNewCheckout: () => void }) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  // Optimistic value shown until the next poll reports the real one.
  const [pending, setPending] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const next = await getEvidence(orderId);
        if (!cancelled && next) {
          setEvidence(next);
          setPending(null);
        }
      } catch {
        // keep the last evidence; the next tick retries
      }
    }
    void poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [orderId]);

  async function toggle(checked: boolean) {
    setPending(checked);
    try {
      await setTimeoutNextCharge(checked);
    } catch {
      setPending(null);
    }
  }

  const checked = pending ?? evidence?.timeoutNextCharge ?? false;

  return (
    <aside className="card demo-panel" aria-label="Demo panel">
      <h2>Demo panel</h2>
      <p className="muted">Live evidence from the database and the simulated provider.</p>
      <label className="toggle">
        <input
          type="checkbox"
          data-testid="demo-timeout-toggle"
          checked={checked}
          onChange={(e) => void toggle(e.target.checked)}
        />
        Provider accepts next charge, then times out
      </label>
      <dl>
        <dt>Provider charges</dt>
        <dd data-testid="evidence-charges">{show(evidence?.simulatorCharges)}</dd>
        <dt>Confirmed orders</dt>
        <dd data-testid="evidence-confirmed">{show(evidence?.confirmedOrders)}</dd>
        <dt>Payment attempt</dt>
        <dd data-testid="evidence-attempt">
          {evidence ? (evidence.attempt?.status ?? 'none') : '…'}
          {evidence?.attempt && ` · key ${evidence.attempt.idempotencyKey.slice(0, 8)}…`}
        </dd>
      </dl>
      <button type="button" data-testid="demo-new-checkout-button" onClick={onNewCheckout}>
        New checkout
      </button>
    </aside>
  );
}
