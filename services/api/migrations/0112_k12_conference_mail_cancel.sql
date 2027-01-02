-- PTC-2b (owner 02/01/2027): a manager takes back invitations not sent yet ("pressed by
-- mistake"): the API marks them skipped. Only these two columns.
grant update (state, reason) on k12_conference_mail to ogc_app;
