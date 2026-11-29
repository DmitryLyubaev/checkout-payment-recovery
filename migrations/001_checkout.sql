create schema if not exists checkout;

create table checkout.orders (
  id uuid primary key default gen_random_uuid(),
  item_name text not null,
  amount_cents integer not null check (amount_cents > 0),
  currency char(3) not null,
  created_at timestamptz not null default now()
);

create table checkout.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references checkout.orders (id),
  idempotency_key uuid not null unique default gen_random_uuid(),
  status text not null check (status in ('sent', 'uncertain', 'succeeded')),
  provider_charge_id text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table checkout.order_confirmations (
  order_id uuid primary key references checkout.orders (id),
  payment_attempt_id uuid not null unique references checkout.payment_attempts (id),
  provider_charge_id text not null,
  confirmed_at timestamptz not null default now()
);
