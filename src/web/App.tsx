import { useEffect, useState } from 'react';
import { createCheckout } from './api.ts';
import { CheckoutPage } from './CheckoutPage.tsx';
import { DemoPanel } from './DemoPanel.tsx';

const CHECKOUT_PATH = /^\/checkout\/([^/]+)\/?$/;

function orderIdFromPath(): string | null {
  const match = CHECKOUT_PATH.exec(window.location.pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

export function App() {
  const [orderId, setOrderId] = useState<string | null>(orderIdFromPath);
  const [error, setError] = useState(false);

  // "/" (or any other path) starts a fresh checkout and moves to its own URL.
  useEffect(() => {
    if (orderId) return;
    let cancelled = false;
    createCheckout().then(
      (view) => {
        if (cancelled) return;
        history.replaceState(null, '', `/checkout/${view.orderId}`);
        setOrderId(view.orderId);
      },
      () => {
        if (!cancelled) setError(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  function startNewCheckout() {
    history.replaceState(null, '', '/');
    setError(false);
    setOrderId(null);
  }

  if (!orderId) {
    return (
      <main className="layout">
        <p className="muted">{error ? 'Could not start a checkout. Is the API running?' : 'Starting checkout…'}</p>
      </main>
    );
  }
  return (
    <main className="layout">
      <CheckoutPage key={orderId} orderId={orderId} onNewCheckout={startNewCheckout} />
      <DemoPanel key={`demo-${orderId}`} orderId={orderId} onNewCheckout={startNewCheckout} />
    </main>
  );
}
