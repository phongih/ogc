-- BR-1 (owner 22/12): the school's logo (an image of its library) on the app's header and its
-- public pages; and the mascot's moods — a picture and a few lines for welcome, thinking,
-- encouraging and celebrating, used on the learner's lessons.
alter table brand_profile add column logo_image_id uuid;
grant update (logo_image_id) on brand_profile to ogc_app;

alter table school_mascot add column moods jsonb not null default '{}'::jsonb
  check (jsonb_typeof(moods) = 'object');
