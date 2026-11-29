create schema if not exists provider;

create table provider.charges (
  id text primary key,
  idempotency_key text not null unique,
  reference text not null,
  amount_cents integer not null check (amount_cents > 0),
  currency char(3) not null,
  created_at timestamptz not null default now()
);

create index charges_reference_idx on provider.charges (reference);
