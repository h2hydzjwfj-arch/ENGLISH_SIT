create table public.tutor_attempts (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
 lesson_id text not null, mode text not null check(mode in ('full','review')), question_indices integer[] not null,
 answers jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), finished_at timestamptz, score integer check(score between 0 and 100)
);
create unique index tutor_active_attempt on public.tutor_attempts(user_id,lesson_id,mode) where finished_at is null;
create index tutor_attempt_user_date on public.tutor_attempts(user_id,updated_at desc);
create table public.tutor_mistakes (
 id bigint generated always as identity primary key, user_id uuid not null references public.profiles(id) on delete cascade,
 attempt_id uuid not null references public.tutor_attempts(id) on delete cascade, lesson_id text not null, question_index integer not null, topic text not null, error_type text not null, question text not null, answer jsonb not null, expected text not null, created_at timestamptz not null default now(), unique(attempt_id,question_index)
);
create index tutor_mistakes_user_date on public.tutor_mistakes(user_id,created_at desc);
create table public.tutor_srs (
 user_id uuid not null references public.profiles(id) on delete cascade, lesson_id text not null, interval_days integer not null default 1 check(interval_days between 1 and 365), ease_factor numeric(5,2) not null default 2.50 check(ease_factor>=1.30), repetitions integer not null default 0, last_quality integer check(last_quality between 0 and 5), due_at timestamptz not null default now(), updated_at timestamptz not null default now(), primary key(user_id,lesson_id)
);
alter table public.tutor_attempts enable row level security;
alter table public.tutor_mistakes enable row level security;
alter table public.tutor_srs enable row level security;
revoke all on public.tutor_attempts,public.tutor_mistakes,public.tutor_srs from public,anon,authenticated;
grant select,insert,update,delete on public.tutor_attempts,public.tutor_mistakes,public.tutor_srs to service_role;
grant usage,select on sequence public.tutor_mistakes_id_seq to service_role;
create function public.tutor_answer(p_user uuid,p_attempt uuid,p_index integer,p_answer jsonb,p_correct boolean,p_topic text,p_type text,p_question text,p_expected text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.tutor_attempts%rowtype; v jsonb;
begin
 select * into a from public.tutor_attempts where id=p_attempt and user_id=p_user for update;
 if not found or a.finished_at is not null or not p_index=any(a.question_indices) then raise exception 'invalid attempt'; end if;
 v:=a.answers->p_index::text;
 if v is not null then return v; end if;
 v:=jsonb_build_object('answer',p_answer,'correct',p_correct);
 update public.tutor_attempts set answers=jsonb_set(answers,array[p_index::text],v,true),updated_at=now() where id=p_attempt;
 if not p_correct then
 insert into public.tutor_mistakes(user_id,attempt_id,lesson_id,question_index,topic,error_type,question,answer,expected) values(p_user,p_attempt,a.lesson_id,p_index,p_topic,p_type,p_question,p_answer,p_expected) on conflict do nothing;
 end if;
 return v;
end $$;
create function public.tutor_finish(p_user uuid,p_attempt uuid,p_level text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.tutor_attempts%rowtype; old public.tutor_srs%rowtype; n integer; good integer; pct integer; q integer; ease numeric; reps integer; days integer;
begin
 select * into a from public.tutor_attempts where id=p_attempt and user_id=p_user for update;
 if not found then raise exception 'invalid attempt'; end if;
 if a.finished_at is not null then return jsonb_build_object('score',a.score,'alreadyFinished',true); end if;
 n:=cardinality(a.question_indices);
 if n<1 or exists(select 1 from unnest(a.question_indices) i where not (a.answers ? i::text)) then raise exception 'incomplete answers'; end if;
 select count(*) into good from unnest(a.question_indices) i where (a.answers->i::text->>'correct')::boolean;
 pct:=round(100.0*good/n);
 q:=case when pct=100 then 5 when pct>=80 then 4 when pct>=60 then 3 when pct>=40 then 2 else 1 end;
 -- Serialize two simultaneous full/review completions on the same student's topic.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text||':'||a.lesson_id,0));
 select * into old from public.tutor_srs where user_id=p_user and lesson_id=a.lesson_id for update;
 ease:=greatest(1.30,coalesce(old.ease_factor,2.50)+0.1-(5-q)*(0.08+(5-q)*0.02));
 if q<4 then reps:=0;days:=2;
 else reps:=coalesce(old.repetitions,0)+1;days:=case when reps=1 then 1 when reps=2 then 6 else least(365,greatest(1,round(coalesce(old.interval_days,1)*ease)::integer)) end; end if;
 insert into public.tutor_srs(user_id,lesson_id,interval_days,ease_factor,repetitions,last_quality,due_at,updated_at) values(p_user,a.lesson_id,days,ease,reps,q,now()+make_interval(days=>days),now())
 on conflict(user_id,lesson_id) do update set interval_days=excluded.interval_days,ease_factor=excluded.ease_factor,repetitions=excluded.repetitions,last_quality=excluded.last_quality,due_at=excluded.due_at,updated_at=excluded.updated_at;
 if a.mode='full' then
 insert into public.lesson_progress(user_id,lesson_id,level,status,last_score,best_score,attempts,last_attempt_at,completed_at) values(p_user,a.lesson_id,p_level,case when pct>=80 then 'mastered' else 'practicing' end,pct,pct,1,now(),case when pct>=80 then now() end)
 on conflict(user_id,lesson_id) do update set status=case when greatest(public.lesson_progress.best_score,pct)>=80 then 'mastered' else 'practicing' end,last_score=pct,best_score=greatest(public.lesson_progress.best_score,pct),attempts=public.lesson_progress.attempts+1,last_attempt_at=now(),completed_at=coalesce(public.lesson_progress.completed_at,case when pct>=80 then now() end);
 end if;
 update public.tutor_attempts set finished_at=now(),updated_at=now(),score=pct where id=p_attempt;
 return jsonb_build_object('score',pct,'intervalDays',days,'easeFactor',ease,'quality',q);
end $$;
revoke execute on function public.tutor_answer(uuid,uuid,integer,jsonb,boolean,text,text,text,text),public.tutor_finish(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.tutor_answer(uuid,uuid,integer,jsonb,boolean,text,text,text,text),public.tutor_finish(uuid,uuid,text) to service_role;
insert into public.tutor_srs(user_id,lesson_id,interval_days,ease_factor,repetitions,last_quality,due_at)
select user_id,lesson_id,1,2.50,case when status='mastered' then 1 else 0 end,case when coalesce(last_score,0)>=80 then 4 else 2 end,coalesce(last_attempt_at,completed_at,now())+interval '1 day'
from public.lesson_progress where lesson_id not like 'business:%' on conflict do nothing;