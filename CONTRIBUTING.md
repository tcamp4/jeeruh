# Contributing to Backlog Bear

Use Node.js 24. Install with `npm ci`, then start the seeded development workspace with `npm run dev`. To work on authentication with a fresh database, set `BACKLOGBEAR_DEMO=false` and a dedicated `BACKLOGBEAR_DB` development path. Restart the dev server after server-side edits.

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
- [Build with Backlog Bear](docs/developers.md) covers developer tokens, the standup client and extending the API. `server/catalog.ts` defines the request schemas used by HTTP, MCP and OpenAPI. `server/integrations.ts` scopes reads and routes writes through `server/changes.ts`.
- `src/ProjectActions.tsx` binds project settings to the project selected in the menu. Workspace settings live in `src/Overlays.tsx`.
- `tests/` exercises the actual HTTP API against in-memory databases. The model fixture runs on loopback. The MCP tests launch the adapter using the official client SDK and exercise the [example](examples/standup.mjs).

## Public website

The marketing site in `site/` is a separate static build. It uses the product screenshots in `docs/`. Capture those from fictional demo data only. After `npm ci`, run the following commands from the repository root.

```sh
npm run site:build
python3 -m http.server 4173 --bind 127.0.0.1 --directory site/dist
```

Open [the local website](http://127.0.0.1:4173) and check the tour, full-size previews, navigation and quick-start clipboard on both desktop and phone layouts. Keep `site/dist/` limited to generated public files. The social preview in `site/preview.png` is a 1200 × 630 screenshot of the page header.

The [Fly configuration](site/fly.toml) and [Caddyfile](site/Caddyfile) serve only this static site. For your own deployment, replace the application name, canonical domain, social metadata, redirect and sitemap URLs. After building, deploy from the root with `fly deploy site --remote-only --ha=false` to your own app. The tracker has its own Dockerfile and deployment guides.

## Before opening a pull request

```sh
npm run format
npm run format:check
npm test
npm run build
npm run site:build
docker compose config -q
docker compose -f compose.ai.yaml config -q
docker compose -f compose.hospital.yaml config -q
```

For UI changes, check keyboard use and small screens. Include a screenshot and steps to reproduce the change. For storage changes, explain how existing workspaces upgrade and how to restore a backup. Add a regression test for fixed bugs. Keep credentials, databases, private workspaces and customer screenshots out of commits.
