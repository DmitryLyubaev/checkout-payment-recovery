import { useEffect, useRef, useState } from 'react';
import type { CheckoutView } from '../shared/types.ts';
import { getCheckout, payCheckout } from './api.ts';
import { formatCents } from './money.ts';

type Props = { orderId: string; onNewCheckout: () => void };

export function CheckoutPage({ orderId, onNewCheckout }: Props) {
  // undefined = loading, null = not found
  const [view, setView] = useState<CheckoutView | null | undefined>(undefined);
  const [paying, setPaying] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getCheckout(orderId).then(
      (v) => {
        if (!cancelled) setView(v);
      },
      () => {
        if (!cancelled) setMessage('Could not load this checkout.');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  async function pay() {
    // The ref blocks a second click before React has re-rendered the disabled button.
    if (inFlight.current) return;
    inFlight.current = true;
    setPaying(true);
    setMessage(null);
    try {
      const result = await payCheckout(orderId);
      if (result.view) setView(result.view);
      else if (result.status === 404) setView(null);
      if (result.status === 502) {
        setMessage('The payment provider could not process this request. You can try again.');
      } else if (!result.view && result.status !== 404) {
        setMessage('Something went wrong. You can try again.');
      }
    } catch {
      setMessage('Could not reach the server. You can try again.');
    } finally {
      inFlight.current = false;
      setPaying(false);
    }
  }

  if (view === undefined) {
    return (
      <section className="card">
        <h1>Checkout</h1>
        <p className="muted">{message ?? 'Loading…'}</p>
      </section>
    );
  }

  if (view === null) {
    return (
      <section className="card">
        <h1>Checkout</h1>
        <p className="status" data-testid="checkout-status">Checkout not found</p>
        <button type="button" data-testid="new-checkout-button" onClick={onNewCheckout}>
          New checkout
        </button>
      </section>
    );
  }

  const statusText = paying
    ? 'Processing payment…'
    : view.state === 'confirmed'
      ? 'Order confirmed'
      : view.state === 'checking'
        ? 'Checking payment status…'
        : 'Ready to pay';
  const price = formatCents(view.amountCents, view.currency);

  return (
    <section className="card">
      <h1>Checkout</h1>
      <div className="line-item">
        <span>{view.itemName}</span>
        <strong>{price}</strong>
      </div>
      <p className="status" data-testid="checkout-status" role="status">{statusText}</p>
      {message && <p className="error">{message}</p>}
      {view.state === 'ready' && (
        <button type="button" className="primary" data-testid="pay-button" disabled={paying} onClick={pay}>
          Pay {price}
        </button>
      )}
      {view.state === 'checking' && !paying && (
        <button type="button" data-testid="check-status-button">Check payment status</button>
      )}
      {view.state === 'confirmed' && view.confirmation && (
        <>
          <p className="muted">
            Charge ID: <code data-testid="confirmation-charge-id">{view.confirmation.providerChargeId}</code>
          </p>
          <button type="button" data-testid="new-checkout-button" onClick={onNewCheckout}>
            New checkout
          </button>
        </>
      )}
    </section>
  );
}
