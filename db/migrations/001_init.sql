-- SIGNAL application data (Postgres). Application state only: no raw transactions or customer features
-- (engine outputs stay as files). Customers appear only as pseudonyms (C-xxxxx); passwords only as scrypt hashes.
CREATE TABLE IF NOT EXISTS users (
  id           text PRIMARY KEY,
  username     text NOT NULL UNIQUE,
  display_name text NOT NULL,
  role         text NOT NULL CHECK (role IN ('viewer', 'rm', 'supervisor', 'admin')),
  salt         text NOT NULL,
  hash         text NOT NULL,
  active       boolean NOT NULL DEFAULT true,
  created_at   text NOT NULL
);

-- login failures and locks per username (also for users that come from SIGNAL_USERS)
CREATE TABLE IF NOT EXISTS login_failures (
  username     text PRIMARY KEY,
  failures     integer NOT NULL DEFAULT 0,
  locked_until text
);

CREATE TABLE IF NOT EXISTS revoked_sessions (
  sid        text PRIMARY KEY,
  revoked_at text NOT NULL
);

-- decisions, including Sell proposals (status pending_approval -> approved/rejected by another supervisor)
CREATE TABLE IF NOT EXISTS decisions (
  id             bigserial PRIMARY KEY,
  ts             text NOT NULL,
  dataset        text NOT NULL,
  as_of          text NOT NULL,
  pid            text NOT NULL CHECK (pid ~ '^C-[0-9]{5}$'),
  action_shown   text NOT NULL,
  decision       text NOT NULL,
  reason         text NOT NULL,
  user_id        text NOT NULL,
  username       text NOT NULL,
  display_name   text NOT NULL,
  role           text NOT NULL,
  rule_id        text NOT NULL,
  engine_version text NOT NULL,
  status         text NOT NULL,
  reviewed_by    text,
  reviewed_name  text,
  reviewed_at    text,
  review_reason  text
);
CREATE INDEX IF NOT EXISTS decisions_dataset_idx ON decisions (dataset, id DESC);
CREATE INDEX IF NOT EXISTS decisions_pid_idx ON decisions (pid);

-- the audit trail: append-only, enforced by the database (see the triggers below)
CREATE TABLE IF NOT EXISTS audit_events (
  id       bigserial PRIMARY KEY,
  ts       text NOT NULL,
  user_id  text,
  username text,
  role     text,
  ip_hash  text,
  event    text NOT NULL,
  pid      text CHECK (pid IS NULL OR pid ~ '^C-[0-9]{5}$'),
  details  text NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_event_idx ON audit_events (event, id DESC);

CREATE OR REPLACE FUNCTION signal_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END
$$;
DROP TRIGGER IF EXISTS audit_no_update_delete ON audit_events;
CREATE TRIGGER audit_no_update_delete BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION signal_audit_append_only();
DROP TRIGGER IF EXISTS audit_no_truncate ON audit_events;
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION signal_audit_append_only();

-- small JSON settings: branch capacities (J1), pilots and their seeds (J2), config proposals (J4),
-- upload metadata (D2). Assignments are reproducible from the recorded seed, so they are not stored row by row.
CREATE TABLE IF NOT EXISTS settings (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at text NOT NULL
);
