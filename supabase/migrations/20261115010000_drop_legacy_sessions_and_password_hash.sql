-- Legacy sessions and local password_hash are superseded by Better Auth tables.
drop table if exists public.sessions;

alter table public.accounts
  drop column if exists password_hash;
