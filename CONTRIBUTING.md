# Contributing to Jeeruh

Use Node.js 24. Install with `npm ci`, then start the seeded development workspace with `npm run dev`. To work on authentication with a fresh database, set `JEERUH_DEMO=false` and a dedicated `JEERUH_DB` development path. Restart the dev server after server-side edits.

## Code map

- `src/` contains the React workspace, board, dialogs, agent and responsive styles.
- `shared/model.ts` defines the data contract, board scope and graph helpers.
- `shared/search.ts`, `shared/csv.ts` and `shared/reports.ts` handle query evaluation, Jira data mapping and sprint metrics.
- `server/api.ts` and `server/store.ts` hold the HTTP and storage layers. See `server/database.ts` for SQLite and PostgreSQL.
- `server/security.ts`, `server/oidc.ts`, `server/privacy.ts` and `server/permissions.ts` enforce security controls.
- `deploy/` and `scripts/` contain the offline installation, Kubernetes and recovery tooling.
- `server/actions.ts` applies workspace edits. `server/workflows.ts` validates fields and transitions, runs automation rules and records observations.
- `server/files.ts` validates supporting files and checks access for upload, removal and download.
- `server/agent.ts` and `server/triage.ts` implement model integration and local analysis.
- `tests/` exercises the actual HTTP API against in-memory databases. The model fixture runs on loopback.

## Before opening a pull request

```sh
npm run format
npm run format:check
npm test
npm run build
docker compose config -q
docker compose -f compose.ai.yaml config -q
docker compose -f compose.hospital.yaml config -q
```

For UI changes, check keyboard use and small screens. Include a screenshot and steps to reproduce the change. For storage changes, explain how existing workspaces upgrade and how to restore a backup. Add a regression test for fixed bugs. Keep credentials, databases, private workspaces and customer screenshots out of commits.
