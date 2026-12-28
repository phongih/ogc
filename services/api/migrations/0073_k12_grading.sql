-- K12-3b (owner 28/12): teachers grade their class's OGC tasks; families see a task's results
-- when its teacher publishes it. ManageBac tasks stay read only (their grades come from the sync).
--   max_points   a task graded on points (DP papers, PYP)
--   boundaries   the lowest points for each grade: [{ "grade": "7", "min": 33 }, …] (DP 1–7)
--   published_*  families see the results from then; unpublishing hides them again
alter table k12_task
  add column max_points   numeric(8, 2) check (max_points is null or max_points > 0),
  add column boundaries   jsonb,
  add column published_at timestamptz,
  add column published_by text;
alter table k12_task add constraint k12_task_publish_own check (published_at is null or source = 'ogc');
