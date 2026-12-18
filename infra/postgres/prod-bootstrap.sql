-- One-time setup of the production database (PHASES 5.12): the production counterpart of
-- infra/docker/postgres/init/01-init.sh, without the test and Langfuse databases. Run it once,
-- as the Postgres superuser, in the database the app uses (`evidence`), before the first deploy:
--
--   psql -v ON_ERROR_STOP=1 -U postgres -d evidence \
--     -v owner_password='…' -v app_password='…' -v auth_password='…' \
--     -f prod-bootstrap.sql
--
-- - evidence_owner: owns the schema and runs migrations (the `migrate` release step). Not a
--   superuser, so it cannot bypass RLS by accident either.
-- - evidence_app: the role the API and worker connect as. It owns nothing and cannot bypass RLS,
--   so tenant policies always apply. Grants come from migrations.
-- - evidence_auth: the role only Better Auth connects as; migrations give it the auth tables only.

CREATE ROLE evidence_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
  PASSWORD :'owner_password';
CREATE ROLE evidence_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
  PASSWORD :'app_password';
CREATE ROLE evidence_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
  PASSWORD :'auth_password';

CREATE EXTENSION IF NOT EXISTS vector;

SELECT format('ALTER DATABASE %I OWNER TO evidence_owner', current_database()) \gexec
ALTER SCHEMA public OWNER TO evidence_owner;
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO evidence_app, evidence_auth', current_database()) \gexec
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO evidence_app, evidence_auth;
