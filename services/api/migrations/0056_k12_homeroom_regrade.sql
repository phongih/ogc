-- K12-MB-2e (owner 25/12, OGC-ADR-091): ManageBac's grade_number is one more than the grade (Grade 1
-- is 2, Grade 10 is 11, DP 1 is 12; seen in EduOS's data). The first SNA import put homerooms and
-- subject classes one grade too high; the next import puts them back, so homerooms' grade must be
-- changeable (they have no member yet: students come with MB-3).
grant update (grade_id) on k12_homeroom to ogc_app;
