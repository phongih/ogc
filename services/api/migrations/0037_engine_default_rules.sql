-- UI-6 (owner 23/12): a school opened in production had no Decision Engine rules (the fixed set was
-- only seeded for the synthetic organizations). The API now installs the fixed set — paused — the
-- first time staff open the engine, so ogc_app may insert rules (never delete them).
grant insert on engine_rule to ogc_app;
