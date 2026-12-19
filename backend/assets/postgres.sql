CREATE OR REPLACE FUNCTION vira_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Audit entries are immutable'; END;
  $$;
  CREATE OR REPLACE TRIGGER vira_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION vira_no_change();
