import type { ChargeRequest } from '../shared/types.ts';

export type ProviderOutcome =
  | { kind: 'charged'; chargeId: string }
  | { kind: 'uncertain'; reason: 'timeout' | 'network' | 'server_error' }
  | { kind: 'rejected'; status: number };

export type ProviderClient = {
  createCharge(req: ChargeRequest): Promise<ProviderOutcome>;
  getMode(): Promise<boolean>;
  setMode(on: boolean): Promise<boolean>;
  countCharges(reference: string): Promise<number>;
};

function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

export function createProviderClient(opts: { baseUrl: string; timeoutMs: number }): ProviderClient {
  const base = opts.baseUrl.replace(/\/+$/, '');

  async function json<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(opts.timeoutMs) });
    if (!res.ok) throw new Error(`provider ${path} responded ${res.status}`);
    return (await res.json()) as T;
  }

  return {
    async createCharge(req) {
      try {
        const res = await fetch(`${base}/charges`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': req.idempotencyKey },
          body: JSON.stringify({
            amountCents: req.amountCents,
            currency: req.currency,
            reference: req.reference,
          }),
          signal: AbortSignal.timeout(opts.timeoutMs),
        });
        if (res.status >= 500) return { kind: 'uncertain', reason: 'server_error' };
        if (!res.ok) return { kind: 'rejected', status: res.status };
        const charge = (await res.json()) as { id: string };
        return { kind: 'charged', chargeId: charge.id };
      } catch (err) {
        return { kind: 'uncertain', reason: isAbort(err) ? 'timeout' : 'network' };
      }
    },
    async getMode() {
      return (await json<{ timeoutNextCharge: boolean }>('/admin/mode')).timeoutNextCharge;
    },
    async setMode(on) {
      const body = await json<{ timeoutNextCharge: boolean }>('/admin/mode', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ timeoutNextCharge: on }),
      });
      return body.timeoutNextCharge;
    },
    async countCharges(reference) {
      const body = await json<{ count: number }>(
        `/admin/charges/count?reference=${encodeURIComponent(reference)}`,
      );
      return body.count;
    },
  };
}
