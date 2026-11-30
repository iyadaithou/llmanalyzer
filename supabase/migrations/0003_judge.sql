-- LLM-as-judge runs. Separate from chat sessions: one judge model scores
-- many paired rows (model answer vs reference), then the run exports.

create extension if not exists "pgcrypto";

create table if not exists public.judge_runs (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null default 'Untitled judge run',
  judge_model         text not null,
  prompt_template     text not null,
  rubric_text         text,
  sample_size         integer not null default 10,
  status              text not null default 'ready',
  answer_filename     text,
  reference_filename  text,
  key_columns         jsonb not null default '[]'::jsonb,
  answer_column       text,
  reference_column    text,
  category_column     text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.judge_items (
  id                uuid primary key default gen_random_uuid(),
  run_id            uuid not null references public.judge_runs(id) on delete cascade,
  row_index         integer not null,
  in_sample         boolean not null default false,
  keys              jsonb not null default '{}'::jsonb,
  model_answer      text,
  reference_answer  text,
  category          text,
  score             numeric,
  label             text,
  reason            text,
  raw_response      text,
  error             text,
  judged_at         timestamptz,
  created_at        timestamptz not null default now()
);

create unique index if not exists judge_items_run_row_uq
  on public.judge_items(run_id, row_index);
create index if not exists judge_items_run_idx
  on public.judge_items(run_id, in_sample);

create or replace function public.tg_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists judge_runs_touch on public.judge_runs;
create trigger judge_runs_touch
  before update on public.judge_runs
  for each row execute function public.tg_touch_updated_at();

-- App auth is the password gate. The server uses the service-role key.
-- anon is included so a project that was wired with the anon key still works.
grant usage on schema public to anon, authenticated, service_role;
grant all on table public.judge_runs, public.judge_items to anon, authenticated, service_role;
