-- p02b_r3_guard.sql — OGC admission-guard amendment (S2b): bring IIOS r3
-- (p01c recovery/onboarding) under the p02 cluster guard.
--
-- WHAT IT DOES, as `bootstrap`, AFTER p01c on a cluster already guarded by p02:
--   1. extends the AZG7 EXECUTE allowlist (guard.exec_allow) with EXACTLY the eight r3
--      ceremony functions that the reviewed p01c grants EXECUTE to iios_app;
--   2. re-baselines the drift registry (guard.snapshot()) to the r3 reality — p01c adds
--      two governed authz tables (authz.recovery_cases, authz.onboarding_cases) and
--      owner_ins policies on authz.persons / authz.principal_persons, so the r2 snapshot
--      would otherwise read as drifted;
--   3. re-asserts the FULL admission + onboarding gate (the identical assertion p02 runs
--      at install). Applying this file green IS the proof that r3 sits cleanly under the
--      guard.
--
-- GOVERNANCE / PROVENANCE:
--   * This is an OGC amendment, NOT part of the vendored, hash-pinned r1–r3 kernel.
--     p02_guard.sql is UNCHANGED (byte-for-byte; its PROVENANCE.md hash still holds).
--     PROVENANCE.md §"Admission guard" names this exact change: "extending AZG7 for the
--     r3 functions is a reviewed change in its own right."
--   * Review-state: PENDING independent 33.S review. NOT self-signed. Synthetic/dev only;
--     no real or children's data. HELD for any real-data path.
--   * Applied as the cluster's sole superuser `bootstrap` (OB1). The superuser session
--     bypasses the live guard event trigger (p02 guard.on_ddl_end, K5), so p01c + this
--     amendment are a sanctioned break-glass change; correctness is not assumed from the
--     bypass but proven by the gate assertion at the tail.
--   * Idempotent / safe to re-run (ON CONFLICT DO NOTHING; snapshot + assert are pure).
\set ON_ERROR_STOP on
BEGIN;

-- 1) AZG7 — admit exactly the eight r3 functions p01c grants EXECUTE to iios_app.
--    authz._person_of(uuid) is an internal helper (p01c REVOKEs it from PUBLIC and does
--    NOT grant it to iios_app); it is deliberately absent here, so the guard keeps biting
--    on it. Signatures are the regprocedure text AZG7 compares against (p.oid::regprocedure).
INSERT INTO guard.exec_allow (fn, grantee) VALUES
 ('authz.guardian_link_usable(uuid,uuid)','iios_app'),
 ('authz.recovery_open(uuid,uuid,text)','iios_app'),
 ('authz.recovery_approve(uuid)','iios_app'),
 ('authz.recovery_apply(uuid)','iios_app'),
 ('authz.recovery_abort(uuid,text)','iios_app'),
 ('authz.onboard_propose(uuid,uuid,text,text)','iios_app'),
 ('authz.onboard_approve(uuid)','iios_app'),
 ('authz.onboard_apply(uuid)','iios_app')
ON CONFLICT (fn, grantee) DO NOTHING;

-- 2) re-baseline the drift registry to include the r3 objects and policies.
SELECT guard.snapshot();

-- 3) re-assert the full gate (same assertion as p02's install tail). Green == proof.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM guard.admission_violations()) THEN
    RAISE EXCEPTION 'p02b r3 guard: admission gate failed: %',
      (SELECT string_agg(x, '; ') FROM guard.admission_violations() x);
  END IF;
  IF EXISTS (SELECT 1 FROM guard.onboarding_violations()) THEN
    RAISE EXCEPTION 'p02b r3 guard: onboarding gate failed: %',
      (SELECT string_agg(x, '; ') FROM guard.onboarding_violations() x);
  END IF;
END $$;

COMMIT;
