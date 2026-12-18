-- Validate every NOT VALID foreign key in the public schema, one at a time. Read-mostly: VALIDATE scans the child table
-- under SHARE UPDATE EXCLUSIVE (reads and writes continue). A constraint whose rows still reference missing parents is
-- reported and left NOT VALID. Run after resolving the rows found by docs/product-audit/migration-drift/01_orphan_checks.sql.
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f scripts/validate-foreign-keys.sql
DO $$
DECLARE r record; ok int := 0; left_invalid int := 0;
BEGIN
  FOR r IN SELECT c.conrelid::regclass AS tbl, c.conname FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
           WHERE c.contype = 'f' AND NOT c.convalidated AND n.nspname = 'public' LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', r.tbl, r.conname); ok := ok + 1;
    EXCEPTION WHEN foreign_key_violation THEN
      left_invalid := left_invalid + 1; RAISE NOTICE 'still NOT VALID: % on %', r.conname, r.tbl;
    END;
  END LOOP;
  RAISE NOTICE 'validated %, still not valid %', ok, left_invalid;
END $$;
