-- Username/password accounts and one-time password reset tokens.
alter table public.profiles alter column telegram_id drop not null;

create table if not exists public.auth_credentials (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  username text not null,
  password_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists auth_credentials_username_lower_uidx
  on public.auth_credentials (lower(username));

create table if not exists public.password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists password_reset_tokens_user_expiry_idx
  on public.password_reset_tokens(user_id, expires_at desc);

alter table public.auth_credentials enable row level security;
alter table public.password_reset_tokens enable row level security;
revoke all on public.auth_credentials from anon, authenticated;
revoke all on public.password_reset_tokens from anon, authenticated;
grant all on public.auth_credentials to service_role;
grant all on public.password_reset_tokens to service_role;
