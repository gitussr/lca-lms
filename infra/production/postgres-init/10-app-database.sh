#!/bin/sh
# Runs once, when the Postgres volume is first created. The app gets its own
# database and a role that owns it but is not a superuser.
set -eu

psql -v ON_ERROR_STOP=1 --username postgres <<'SQL'
\getenv app_password APP_DB_PASSWORD
CREATE ROLE lca_lms LOGIN PASSWORD :'app_password';
CREATE DATABASE lca_lms OWNER lca_lms;
REVOKE CONNECT ON DATABASE lca_lms FROM PUBLIC;
SQL
