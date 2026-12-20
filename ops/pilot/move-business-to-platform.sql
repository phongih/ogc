-- OGC-ADR-056: move OGC's business data from the school where it started (the pilot school, where
-- the first platform admin also was its admin) to the OGC Platform organization. Run ONCE, as the
-- postgres superuser (it moves rows between organizations, which RLS rightly forbids the app):
--
--   sudo -u postgres psql -d ogc -v ON_ERROR_STOP=1 -v from=<school org id> -v to=<platform org id> \
--        -f move-business-to-platform.sql
--
-- Moves: plans, customers, OGC invoices, OGC bank transfers, payment settings, and the
-- organization-wizard drafts. Centre wizards, tuition, audit history stay with the school.
-- Refuses if the platform organization already has business data. One transaction.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ogc.move_from', :'from', true), set_config('ogc.move_to', :'to', true);
DO $$
DECLARE f uuid := current_setting('ogc.move_from')::uuid; t uuid := current_setting('ogc.move_to')::uuid;
BEGIN
  IF f = t THEN RAISE EXCEPTION 'from and to are the same organization'; END IF;
  IF EXISTS (SELECT 1 FROM biz_plan WHERE org_id = t) OR EXISTS (SELECT 1 FROM biz_customer WHERE org_id = t)
     OR EXISTS (SELECT 1 FROM biz_settings WHERE org_id = t) THEN
    RAISE EXCEPTION 'the platform organization already has business data — nothing moved';
  END IF;
  -- children before parents would break the composite foreign keys mid-way: switch them off for
  -- this transaction only (every related row moves together, so they hold again at the end)
  SET LOCAL session_replication_role = replica;
  UPDATE biz_bank_txn SET org_id = t WHERE org_id = f;
  UPDATE biz_invoice  SET org_id = t WHERE org_id = f;
  UPDATE biz_customer SET org_id = t WHERE org_id = f;
  UPDATE biz_plan     SET org_id = t WHERE org_id = f;
  UPDATE biz_settings SET org_id = t WHERE org_id = f;
  UPDATE setup_draft  SET org_id = t WHERE org_id = f AND kind = 'org';
  SET LOCAL session_replication_role = origin;
  -- the foreign keys hold again: check them explicitly
  IF EXISTS (SELECT 1 FROM biz_invoice i WHERE NOT EXISTS (SELECT 1 FROM biz_customer c WHERE c.org_id = i.org_id AND c.customer_org = i.customer_org))
     OR EXISTS (SELECT 1 FROM biz_customer c WHERE c.plan_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM biz_plan p WHERE p.org_id = c.org_id AND p.code = c.plan_code))
     OR EXISTS (SELECT 1 FROM biz_bank_txn b WHERE b.invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM biz_invoice i WHERE i.org_id = b.org_id AND i.id = b.invoice_id)) THEN
    RAISE EXCEPTION 'a moved row lost its parent — rolled back';
  END IF;
  RAISE NOTICE 'moved: % plan(s), % customer(s), % invoice(s), % transfer(s), % org draft(s)',
    (SELECT count(*) FROM biz_plan WHERE org_id = t), (SELECT count(*) FROM biz_customer WHERE org_id = t),
    (SELECT count(*) FROM biz_invoice WHERE org_id = t), (SELECT count(*) FROM biz_bank_txn WHERE org_id = t),
    (SELECT count(*) FROM setup_draft WHERE org_id = t AND kind = 'org');
END $$;
COMMIT;
