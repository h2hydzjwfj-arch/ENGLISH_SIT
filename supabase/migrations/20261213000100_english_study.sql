-- English Study: dedicated application database.
-- The browser never receives the Supabase secret/service-role key.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  telegram_id text not null unique,
  telegram_username text,
  telegram_name text,
  picture_url text,
  first_name text,
  last_name text,
  date_of_birth date,
  profile_completed boolean not null default false,
  level text not null default 'A1' check (level in ('A1','A2','B1','B2','C1','C2')),
  skill_scores jsonb not null default '{}'::jsonb,
  level_scores jsonb not null default '{}'::jsonb,
  weak_topics text[] not null default '{}',
  last_login_at timestamptz,
  last_assessment_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress','completed','abandoned')),
  question_set jsonb not null,
  answers jsonb not null default '{}'::jsonb,
  result jsonb,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists assessment_attempts_user_completed_idx
  on public.assessment_attempts(user_id, completed_at desc);

create table if not exists public.lesson_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  lesson_id text not null,
  level text not null,
  status text not null default 'new' check (status in ('new','practicing','mastered')),
  last_score integer not null default 0 check (last_score between 0 and 100),
  best_score integer not null default 0 check (best_score between 0 and 100),
  attempts integer not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz,
  completed_at timestamptz,
  unique(user_id, lesson_id)
);
create index if not exists lesson_progress_user_status_idx
  on public.lesson_progress(user_id, status);

create table if not exists public.vocabulary_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  word text not null,
  translation text not null,
  example text,
  repetitions integer not null default 0 check (repetitions >= 0),
  interval_days integer not null default 0 check (interval_days >= 0),
  ease_factor numeric(4,2) not null default 2.50 check (ease_factor >= 1.30),
  due_at timestamptz not null default now(),
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(user_id, word)
);
create index if not exists vocabulary_due_idx on public.vocabulary_items(user_id, due_at);

alter table public.profiles enable row level security;
alter table public.assessment_attempts enable row level security;
alter table public.lesson_progress enable row level security;
alter table public.vocabulary_items enable row level security;

revoke all on public.profiles from anon, authenticated;
revoke all on public.assessment_attempts from anon, authenticated;
revoke all on public.lesson_progress from anon, authenticated;
revoke all on public.vocabulary_items from anon, authenticated;

grant all on public.profiles to service_role;
grant all on public.assessment_attempts to service_role;
grant all on public.lesson_progress to service_role;
grant all on public.vocabulary_items to service_role;
