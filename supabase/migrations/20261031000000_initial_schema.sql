-- Supabase / PostgreSQL Schema for Teemup (Meta-Progression, Auth, Shop, Battle Pass)
-- Follows Supabase Postgres Best Practices (RLS enabled, FK indexes, bigint timestamps, atomic batch RPC)

create table if not exists public.accounts (
  id text primary key,
  username text not null,
  username_lower text not null unique,
  password_hash text not null,
  boss_tokens integer not null default 0 check (boss_tokens >= 0),
  premium_gems integer not null default 0 check (premium_gems >= 0),
  total_boss_kills integer not null default 0 check (total_boss_kills >= 0),
  owned_cosmetics jsonb not null default '["default","none"]'::jsonb,
  equipped_skin text not null default 'default',
  equipped_trail text not null default 'none',
  active_boosts jsonb not null default '[]'::jsonb
);

create table if not exists public.season_progress (
  user_id text not null references public.accounts(id) on delete cascade,
  season_id text not null,
  season_xp integer not null default 0 check (season_xp >= 0),
  has_premium_pass boolean not null default false,
  claimed_pass_tiers jsonb not null default '[]'::jsonb,
  primary key (user_id, season_id)
);

create table if not exists public.guest_progress (
  guest_token_hash text primary key,
  boss_tokens integer not null default 0 check (boss_tokens >= 0),
  season_xp integer not null default 0 check (season_xp >= 0),
  last_seen_at bigint not null,
  claimed_by_user_id text default null references public.accounts(id) on delete set null
);

create index if not exists guest_progress_last_seen_at_idx
  on public.guest_progress (last_seen_at);

create index if not exists guest_progress_claimed_by_user_id_idx
  on public.guest_progress (claimed_by_user_id)
  where claimed_by_user_id is not null;

create table if not exists public.sessions (
  token_hash text primary key,
  user_id text not null references public.accounts(id) on delete cascade,
  expires_at bigint not null
);

create index if not exists sessions_user_id_idx
  on public.sessions (user_id);

create index if not exists sessions_expires_at_idx
  on public.sessions (expires_at);

create table if not exists public.payment_events (
  event_id text primary key,
  user_id text not null references public.accounts(id) on delete cascade,
  gems_added integer not null check (gems_added > 0),
  created_at bigint not null
);

create index if not exists payment_events_user_id_idx
  on public.payment_events (user_id);

-- Security: Enable Row Level Security (RLS) on all tables in public schema
-- Backend accesses tables exclusively via service_role / secret key or direct Postgres connection.
alter table public.accounts enable row level security;
alter table public.season_progress enable row level security;
alter table public.guest_progress enable row level security;
alter table public.sessions enable row level security;
alter table public.payment_events enable row level security;

revoke all on table public.accounts from anon, authenticated;
revoke all on table public.season_progress from anon, authenticated;
revoke all on table public.guest_progress from anon, authenticated;
revoke all on table public.sessions from anon, authenticated;
revoke all on table public.payment_events from anon, authenticated;

-- Atomic Batch RPC for Boss Kill Rewards (handles 30+ players in a single round-trip)
create or replace function public.grant_boss_kill_rewards_batch(
  p_user_ids text[],
  p_user_tokens integer[],
  p_user_xp integer[],
  p_user_kills integer[],
  p_guest_hashes text[],
  p_guest_tokens integer[],
  p_guest_xp integer[],
  p_season_id text,
  p_now_ms bigint
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce(array_length(p_user_ids, 1), 0) > 0 then
    with input_users as (
      select *
      from unnest(p_user_ids, p_user_tokens, p_user_xp, p_user_kills)
        as t(user_id, boss_tokens, season_xp, kills)
    ),
    updated_accounts as (
      update public.accounts a
      set boss_tokens = a.boss_tokens + u.boss_tokens,
          total_boss_kills = a.total_boss_kills + u.kills
      from input_users u
      where a.id = u.user_id
      returning a.id, u.season_xp
    )
    insert into public.season_progress (
      user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
    )
    select ua.id, p_season_id, ua.season_xp, false, '[]'::jsonb
    from updated_accounts ua
    where ua.season_xp > 0
    on conflict (user_id, season_id) do update set
      season_xp = public.season_progress.season_xp + excluded.season_xp;
  end if;

  if coalesce(array_length(p_guest_hashes, 1), 0) > 0 then
    insert into public.guest_progress (
      guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
    )
    select g.guest_token_hash, g.boss_tokens, g.season_xp, p_now_ms, null
    from unnest(p_guest_hashes, p_guest_tokens, p_guest_xp)
      as g(guest_token_hash, boss_tokens, season_xp)
    on conflict (guest_token_hash) do update set
      boss_tokens = case
        when public.guest_progress.claimed_by_user_id is null
        then public.guest_progress.boss_tokens + excluded.boss_tokens
        else public.guest_progress.boss_tokens
      end,
      season_xp = case
        when public.guest_progress.claimed_by_user_id is null
        then public.guest_progress.season_xp + excluded.season_xp
        else public.guest_progress.season_xp
      end,
      last_seen_at = case
        when public.guest_progress.claimed_by_user_id is null
        then greatest(public.guest_progress.last_seen_at, excluded.last_seen_at)
        else public.guest_progress.last_seen_at
      end;
  end if;
end;
$$;

revoke execute on function public.grant_boss_kill_rewards_batch(
  text[], integer[], integer[], integer[], text[], integer[], integer[], text, bigint
) from public, anon, authenticated;
