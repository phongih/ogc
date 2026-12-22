-- PB-1 (owner 22/12): the public enquiry and the referral (/join) forms may take a contact phone
-- (and a parent's name) so the center can call back — only with the person's consent, shown to
-- admissions staff only, and removed 12 months after the enquiry unless the learner enrolled.
alter table lead add column contact_name text
  check (contact_name is null or length(contact_name) between 2 and 60);
-- E.164 without "+": a Viet Nam mobile
alter table lead add column contact_phone text
  check (contact_phone is null or contact_phone ~ '^84[35789][0-9]{8}$');
-- which consent text the person agreed to
alter table lead add column contact_consent text
  check (contact_consent is null or contact_consent in ('enquiry-v1'));
alter table lead add column contact_consent_at timestamptz;
alter table lead add column contact_purge_at timestamptz;
alter table lead add constraint lead_contact_consented check (
  contact_phone is null
  or (contact_consent is not null and contact_consent_at is not null and contact_purge_at is not null));
-- the purge (and nothing else) clears them
grant update (contact_name, contact_phone, contact_consent, contact_consent_at, contact_purge_at) on lead to ogc_app;
