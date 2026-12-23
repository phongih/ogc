-- TR-1 (owner 23/12): after a live lesson, each learner's report (attendance, stars, answers in
-- class) reaches the family — in the app, and by Zalo for those who choose the new event
-- "class_report". New contacts get it by default; contacts already on record keep their choice.
alter table notify_contact drop constraint if exists notify_contact_events_check;
alter table notify_contact add constraint notify_contact_events_check
  check (events <@ array['letter', 'course_due', 'tuition_due', 'schedule_change', 'class_report']);
alter table notify_contact alter column events
  set default array['letter', 'course_due', 'tuition_due', 'schedule_change', 'class_report'];
alter table notify_outbox drop constraint if exists notify_outbox_event_check;
alter table notify_outbox add constraint notify_outbox_event_check
  check (event in ('letter', 'course_due', 'tuition_due', 'schedule_change', 'class_report'));
