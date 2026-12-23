-- PB-2 (owner 23/12): a school adds a course to its catalog from the app (the catalog was loaded
-- only by the setup tools, so a school without one could not show any course publicly).
grant insert on course to ogc_app;
