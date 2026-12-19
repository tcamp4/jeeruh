# Contributing to Backlog Bear

Use Rust 1.92 or newer with rustfmt, Node.js 24, a C compiler and OpenSSL. Linux builds also require the OpenSSL development headers and pkg-config. Install with `npm ci`, then start the seeded development workspace with `npm run dev`. To work on authentication with a fresh database, set `BACKLOGBEAR_DEMO=false` and a dedicated `BACKLOGBEAR_DB` development path. Restart the dev server after server-side edits.

## Code map

- `src/` contains the React workspace, board, dialogs, agent and responsive styles.
- `shared/model.ts` defines the data contract, board scope and graph helpers.
- `shared/search.ts`, `shared/csv.ts` and `shared/reports.ts` handle query evaluation, Jira data mapping and sprint metrics.
- `backend/src/api.rs` serves HTTP. `backend/src/db.rs` handles SQLite and PostgreSQL, transactions, provisioning and audit integrity.
- `backend/src/config.rs`, `auth.rs`, `sso.rs`, `crypto.rs` and `access.rs` enforce startup policy, identity, session and visibility checks.
- `deploy/` and `scripts/` contain the offline installation, Kubernetes and recovery tooling.
- `backend/src/actions.rs` applies workspace edits. `backend/src/workflow.rs` validates fields and transitions, runs automation rules and records observations.
- `backend/src/files.rs` validates supporting files and checks access for upload, removal and download.
- `backend/src/agent.rs` implements model integration, privacy filtering and local analysis.
- [Build with Backlog Bear](docs/developers.md) covers developer tokens, the standup client and extending the API. `server/catalog.ts` defines the request schemas used by HTTP, MCP and OpenAPI. `backend/src/tools.rs` scopes reads and routes writes through `Tx::commit`. `backend/src/search.rs` evaluates tool queries.
- `src/ProjectActions.tsx` binds project settings to the project selected in the menu. Workspace settings live in `src/Overlays.tsx`.
- `tests/` starts the Rust binary against temporary SQLite databases initialized by the previous server. Model and HTTPS identity fixtures run on loopback. The MCP tests launch the adapter using the official client SDK and exercise the [example](examples/standup.mjs).

## Backend workflow

Run `cargo test --manifest-path backend/Cargo.toml --locked` for the Rust tests. `npm test` also exercises the API and MCP adapter against the compiled service. For a temporary PostgreSQL cluster, put `initdb`, `pg_ctl` and `psql` on your path and run `BACKLOGBEAR_TEST_PG=1 npm test` as an unprivileged user. This test uses a private Unix socket. It ignores any existing database URL.

The previous Node implementation remains a compatibility reference for the tests and benchmarks. `npm run test:legacy` runs the original HTTP implementation. Run `npm run contracts` after changing the shared request schemas, catalog or demo seed. Commit the generated JSON under `backend/assets/` so a Rust build needs only Cargo. Keep database schema changes compatible with the SQL fixtures in that directory.

`npm run benchmark` compares the Node and release Rust servers with synthetic SQLite databases containing 100 to 10,000 issues. It reports medians from 11 timed requests after three warmups. Request time includes receiving the body. JSON parsing and decompressed response sizes are reported separately. This single-client check cannot predict performance under concurrent production traffic.

## Public website

The marketing site in `site/` is a separate static build. It uses the product screenshots in `docs/`. Capture those from fictional demo data only. After `npm ci`, run the following commands from the repository root.

```sh
npm run site:build
npx vite preview site --host 127.0.0.1 --port 4173 --strictPort
```

Open [the local website](http://127.0.0.1:4173) and check the tour, full-size previews, navigation and quick-start clipboard on both desktop and phone layouts. Keep `site/dist/` limited to generated public files. The social preview in `site/preview.png` is a 1200 × 630 screenshot of the page header.

The [live demo](http://127.0.0.1:4173/demo/) builds the React workspace in Vite's `playground` mode. [Its browser client](src/demo.ts) uses the fictional seed and TypeScript action rules, saving edits in tab-scoped session storage. Open a second tab to check isolation, then try Reset in the first tab. The demo has no API, agent, credentials or uploads. Keep it separate from the development server's `BACKLOGBEAR_DEMO` setting. Run `node --experimental-strip-types --test tests/demo.test.ts` to check demo behavior.

The build uses the checked-in files in `site/demos/`. To refresh them, run `npm run build`, install Playwright locally with `npm install --no-save --package-lock=false playwright` and run `npx playwright install chromium`. Video capture also needs FFmpeg with libx264 and libvpx-vp9.

```sh
node --experimental-strip-types site/capture.mjs phone
node --experimental-strip-types site/capture.mjs board compose insights agent
npm run site:build
```

Each capture starts the Rust app in a temporary demo workspace. The videos zoom in on the relevant controls and add a pointer to the recorded interactions. Check the output for readable text, accurate actions and fictional data before publishing.

To refresh the README after a website build, run `node site/readme.mjs` from the repository root with Playwright, Chromium and FFmpeg's `libwebp_anim` encoder installed. It captures the header and Sprint 24 walkthrough at desktop and phone widths, then converts the four existing recordings to looping WebP files. Check `docs/masthead*.png` and `docs/demos/` before committing. Keep the still images in the README’s `<picture>` elements for readers who prefer reduced motion.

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
