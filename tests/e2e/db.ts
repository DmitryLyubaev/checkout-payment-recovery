import pg from 'pg';
import { loadConfig } from '../../src/shared/config.ts';

const pool = new pg.Pool({ connectionString: loadConfig().databaseUrl, max: 2 });

/** Charges the simulated provider holds for this order (its reference is the order id). */
export async function chargeCount(orderId: string): Promise<number> {
  const { rows } = await pool.query('select count(*)::int as n from provider.charges where reference = $1', [orderId]);
  return rows[0].n;
}

export async function confirmationCount(orderId: string): Promise<number> {
  const { rows } = await pool.query('select count(*)::int as n from checkout.order_confirmations where order_id = $1', [orderId]);
  return rows[0].n;
}

export async function chargeIds(orderId: string): Promise<string[]> {
  const { rows } = await pool.query('select id from provider.charges where reference = $1 order by created_at', [orderId]);
  return rows.map((r) => r.id as string);
}

export async function confirmationChargeId(orderId: string): Promise<string | null> {
  const { rows } = await pool.query('select provider_charge_id from checkout.order_confirmations where order_id = $1', [orderId]);
  return rows[0]?.provider_charge_id ?? null;
}

export async function attemptStatus(orderId: string): Promise<string | null> {
  const { rows } = await pool.query('select status from checkout.payment_attempts where order_id = $1', [orderId]);
  return rows[0]?.status ?? null;
}
