-- Add account-wide Global XP and Talent Tree ranks to public.accounts
-- Follows Supabase Postgres Best Practices (bigint for XP, jsonb for talent_ranks, idempotent constraints)

alter table public.accounts
  add column if not exists global_xp bigint not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'accounts_global_xp_non_negative'
      and conrelid = 'public.accounts'::regclass
  ) then
    alter table public.accounts
      add constraint accounts_global_xp_non_negative check (global_xp >= 0);
  end if;
end $$;

alter table public.accounts
  add column if not exists talent_ranks jsonb not null default '{}'::jsonb;
