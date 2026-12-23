# infra/

Infrastructure for LCA LMS (see `docs/LCA LMS — Master Project Prompt v1.0.md` §15, §33).

- **Local development** (F-008): `docker-compose.yml` runs Postgres and Redis. Used through
  `npm run services:up`; see the root `README.md`. Never use it for a real deployment.
- **Production** (internal pilot): [`production/`](production/README.md) runs the whole system on one
  server, with HTTPS, backups and rollback.
