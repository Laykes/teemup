-- Idempotent tracking of applied boss-kill reward batches so retries never double-credit deltas.

create table if not exists public.processed_reward_batches (
  batch_id text primary key,
  season_id text not null,
  created_at bigint not null
);

create index if not exists processed_reward_batches_created_at_idx
  on public.processed_reward_batches (created_at);

alter table public.processed_reward_batches enable row level security;

revoke all on table public.processed_reward_batches from anon, authenticated;
