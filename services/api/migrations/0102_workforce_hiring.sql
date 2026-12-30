-- WF-2c (owner 30/12): hiring, after EduOS's Workforce › Hiring Pipeline (code only): positions
-- (from next year's chosen plan, its gaps, or by hand) and the candidates of each position, by
-- stage, with a log. Candidates' details are personal data: only staff with workforce:manage
-- read or write them; the log and the audit keep no name, e-mail or phone; candidates who were
-- not hired are erased 12 months after their position is closed or filled (and can be erased
-- any time). Nothing is sent to a candidate from OGC.
create table k12_wf_position (
  org_id       uuid not null,
  id           uuid not null,
  title        text not null check (char_length(title) between 1 and 120),
  area         text check (char_length(area) <= 160),
  fte          numeric(3, 2) not null check (fte > 0 and fte <= 1),
  urgency      text not null default 'normal' check (urgency in ('normal', 'high', 'critical')),
  hire_by      date,
  reason       text check (char_length(reason) <= 500),
  status       text not null default 'open' check (status in ('open', 'on_hold', 'filled', 'closed')),
  scenario_id  uuid, -- the plan it came from (kept if the plan is deleted)
  hire_id      text check (char_length(hire_id) <= 40),
  closed_at    timestamptz,
  created_by   text not null,
  created_name text not null check (char_length(created_name) <= 120),
  created_at   timestamptz not null,
  updated_at   timestamptz not null,
  primary key (org_id, id),
  check ((status in ('filled', 'closed')) = (closed_at is not null))
);
create unique index k12_wf_position_hire on k12_wf_position (org_id, scenario_id, hire_id)
  where scenario_id is not null and hire_id is not null;

create table k12_wf_candidate (
  org_id      uuid not null,
  id          uuid not null,
  position_id uuid not null,
  name        text not null check (char_length(name) between 1 and 120),
  email       text check (char_length(email) <= 200),
  phone       text check (char_length(phone) <= 40),
  source      text not null check (source in ('referral', 'website', 'agency', 'job_board', 'direct', 'other')),
  cv_url      text check (cv_url ~ '^https://' and char_length(cv_url) <= 500),
  stage       text not null default 'new'
              check (stage in ('new', 'screening', 'interview', 'offer', 'hired', 'rejected', 'withdrawn')),
  interview_at timestamptz,
  added_by    text not null,
  added_at    timestamptz not null,
  updated_at  timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, position_id) references k12_wf_position (org_id, id) on delete cascade
);
create unique index k12_wf_candidate_email on k12_wf_candidate (org_id, position_id, lower(email))
  where email is not null;

create table k12_wf_candidate_event (
  org_id       uuid not null,
  id           uuid not null,
  candidate_id uuid not null,
  kind         text not null check (kind in ('added', 'stage', 'note', 'interview')),
  stage        text,
  text         text check (char_length(text) <= 1000),
  at_time      timestamptz,
  by_name      text not null check (char_length(by_name) <= 120),
  at           timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, candidate_id) references k12_wf_candidate (org_id, id) on delete cascade
);
create index k12_wf_candidate_event_c on k12_wf_candidate_event (org_id, candidate_id, at);

do $$ declare t text; begin
  foreach t in array array['k12_wf_position', 'k12_wf_candidate', 'k12_wf_candidate_event'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
