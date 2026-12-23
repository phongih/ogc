-- PB-3 (owner 23/12): a school sets its own public address (slug) once, from the Brand page. The
-- policy public_org_add (0015) already limits a row to the organization in scope; the column
-- set is fixed, and there is no update or delete — a public link does not move.
grant insert on public_org to ogc_app;
