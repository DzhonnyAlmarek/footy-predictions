-- Preview-only, additive compatibility migration. NOT for the working Neon branch.
-- Target: billowing-violet-17395870 / br-late-grass-b14rxtc7.
-- Reviewed from read-only catalogs 2026-11-29.
-- Never modify or reset existing password hashes, sessions, forecasts or points.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $$
BEGIN
 IF current_database() <> 'neondb' THEN
   RAISE EXCEPTION 'Unexpected database for preview compatibility migration';
 END IF;
 IF to_regclass('cutover_auth.participant_credentials') IS NULL OR
    to_regclass('cutover_auth.participant_sessions') IS NULL OR
    to_regclass('footy_cutover.predictions') IS NULL THEN
   RAISE EXCEPTION 'Missing preview prerequisites, refusing migration';
 END IF;
 IF EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='cutover_auth' AND table_name='participant_credentials'
     AND column_name='must_change_password'
     AND (data_type<>'boolean' OR is_nullable<>'NO')
 ) THEN
   RAISE EXCEPTION 'Incompatible existing must_change_password column';
 END IF;
END $$;
ALTER TABLE cutover_auth.participant_credentials
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
COMMIT;
