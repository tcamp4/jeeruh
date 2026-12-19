# Operating Backlog Bear

This guide covers the **standard** profile. For an isolated installation, follow the [hospital guide](hospital.md) from the start. Use separate databases and deployment directories for different profiles.

## Deployment

Run one instance per workspace. The production image runs the Rust server as UID and GID 1000 with a read-only application filesystem. The writable data directory is mounted at `/data`. The Compose project name determines the volume name. Keep it stable across updates. The health endpoint is `GET /api/health`.

Run `docker compose up -d --build` from the directory containing `compose.yaml`. Check startup with `docker compose ps` and `docker compose logs --tail=80 backlogbear`. The app serves the SPA and its API at the root of the same origin. Create the first account on loopback before exposing the service.

Set options in a local `.env` file or supply them through your deployment system. Recreate the service after configuration changes. Leave the file out of source control.

| Variable | Default | Purpose |
| --- | --- | --- |
| BACKLOGBEAR_BIND | 127.0.0.1 | Host interface for the published Docker port |
| BACKLOGBEAR_PORT | 3000 | Docker host port |
| BACKLOGBEAR_SECURE_COOKIE | false | Set to true for sessions over HTTPS |
| BACKLOGBEAR_AI_URL | empty | Chat API base including its prefix |
| BACKLOGBEAR_AI_MODEL | empty | Model identifier served by that API |
| BACKLOGBEAR_AI_PRIVACY | redact | Filter common identifiers in requests sent to the model. Options are redact, block and off. |
| BACKLOGBEAR_AI_KEY | empty | Optional bearer key for all workspace users. The native server can read BACKLOGBEAR_AI_KEY_FILE instead. |
| BACKLOGBEAR_AI_ALLOWED_MODELS | default model only | Comma-separated aliases for the chat model selector. Include BACKLOGBEAR_AI_MODEL. |
| BACKLOGBEAR_AI_PERSONAL_KEYS | false | Let users supply a key for one chat at the configured endpoint. Requires HTTPS to the model or loopback, disabled in isolated mode. |
| BACKLOGBEAR_INTEGRATIONS | true | Allow project tokens, the HTTP tools API, OpenAPI and the MCP adapter on standard installations. |
| HOST | 127.0.0.1 | Native server listen address |
| PORT | 3000 | Native production port. Development defaults to 5173 |
| BACKLOGBEAR_DB | data/backlogbear.sqlite | Native production SQLite path. Docker uses /data/backlogbear.sqlite |
| BACKLOGBEAR_DEMO | true in development | Set false to use accounts when developing. Production always disables demo access |

For a team deployment, terminate TLS at your reverse proxy. For example, a Caddy instance on the same host can proxy the default loopback port.

```caddyfile
backlogbear.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Replace the domain with one pointing to that server. Set `BACKLOGBEAR_SECURE_COOKIE=true`, recreate Backlog Bear and access it through the HTTPS domain. Generate invite links from the address your team can reach. If your proxy runs in another container, use a common private network and proxy to `backlogbear:3000`. Allow 4 MiB plus 8 KiB of multipart overhead per file request and a model response time of at least 60 seconds. The built-in request limits use the direct peer address, so a proxy can share one limit across clients.

## Accounts and data

The first local account owns the workspace. Standard projects grant members editor access by default. Owners use **⋯** beside a project name to open **Project access** for its default role and per-member overrides. **Project settings** in the same menu opens workflow, fields, components and automation. The sidebar **Settings** button always opens workspace settings. Viewers can read, editors can also create, update and comment. Only owners manage projects, sprints, membership, deletion, access, exports and audit history. Owners can restrict an issue to selected project members. Owners always retain access. Issue permissions apply to comments and attachments. Removing a member ends their sessions and clears their assignments. Their comments remain. Revoke active invitations separately. Each invitation works once for 48 hours. Backlog Bear sends no email.

Local passwords use scrypt with random salts. Backlog Bear stores digests of session and invitation tokens. Standard sessions expire after 14 days or one hour of inactivity. The most recent 600 activity entries drive the inbox. Calendar days use UTC. Archive audit exports independently. The standard install stores its automatically generated audit key in the database, which provides limited assurance against database administrators.

Each issue can have a JPEG, PNG or WebP cover and up to ten supporting files. Each file may be up to 4 MiB. Supporting files can be PDF, JPEG, PNG, WebP or UTF-8 TXT and LOG. Backlog Bear checks the file extension and content format. It has no built-in malware scanner. Review the file policy with your team, plan storage for uploads and test your scanning process before accepting untrusted files.

Owners can [import and export CSV](jira.md#mapping-and-omissions). Protect these plaintext copies separately. Shared filters expose the query text to project members. Results always use the viewer's access. Private filters belong to the creator.

The server reads a versioned workspace document, scopes each response to the caller and serializes writes. A full refresh includes all issues the user can see, excluding attachment bytes. Single-issue edits can return the changed issue and filtered activity. The server still writes the full document. For unencrypted workspaces the service can reuse a single parsed document after checking its database revision. It recalculates permissions for each request. Encrypted installations skip this cache. Clients poll every 12 seconds while visible. Reopen stale forms after an HTTP 409. Use a local filesystem with SQLite locking and one application process. PostgreSQL uses the same document model. Large installations should benchmark contention, memory, audit growth and recovery.

The native server can use `DATABASE_URL_FILE` with a PostgreSQL connection URL. A new encrypted installation can set `BACKLOGBEAR_DATA_KEY_FILE` and `BACKLOGBEAR_AUDIT_KEY_FILE` to separate files containing 64 random hexadecimal characters each. `BACKLOGBEAR_REQUIRE_MFA=true` requires a data key for local accounts. Enabling encryption on an existing plaintext database requires a separate migration. The server refuses mismatched keys. See [hospital deployment](hospital.md) for a complete working configuration.

## Upgrading to the Rust server

1. Stop the previous application process and back up its database, configuration, data key and audit key. Preserve the volume name or original database path. Test on a copy before switching a live installation.
2. Keep the same database, encryption settings, identity provider and owner. Rust reads the existing SQLite and PostgreSQL schema, issue documents, attachments, password hashes and audit records. The server recognizes the previous `JEERUH_` and `VIRA_` variable prefixes and database filenames. Conflicting values or multiple candidate databases cause startup to fail.
3. For Compose, rebuild with `docker compose up -d --build` using the same project name, file set and data volume. For native installs, follow the [source build](../README.md#develop-locally) and start the release executable from the directory containing `dist/`. The executable reads `.env` in its working directory. Production defaults to loopback on port 3000. Omit `--dev` for every real workspace.
4. Check `GET /api/health`, sign in, open an existing issue and download a known attachment. Save a test change and verify the audit export. For OIDC, test the [signed token requirements](identity.md) before switching traffic.
5. If validation fails, stop Rust before returning to the previous image and database backup. Keep the new database separate to avoid discarding any intervening writes. Never run both servers against the same live workspace during a cutover.

The standalone service requires the release executable, the compiled `dist/` directory and platform TLS libraries. On Debian 12 these are provided by `libssl3` and `ca-certificates`. An optional OpenAI-compatible endpoint, local inference service and the Node.js MCP client adapter remain separate processes.

## Developer access

Workspace owners and members with project access can issue short-lived tokens for one project under **Settings → Developer access**. New tokens default to read-only. Editors can issue write tokens. Share the [MCP and HTTP guide](developers.md) with developers and review which clients may receive project data. A client can forward its results to an external model even when Backlog Bear runs inference locally. The local AI preset isolates the inference service only.

Set `BACKLOGBEAR_INTEGRATIONS=false` and recreate the service to disable the token and tool routes. Disabling the routes leaves existing token records in the database. Revoke unneeded tokens before switching them back on. The hardened profile, required MFA and OpenID Connect always disable these routes. The HTTP tools and the assistant both require the user's current project access.

## Model configuration and data flow

Set both `BACKLOGBEAR_AI_URL` and `BACKLOGBEAR_AI_MODEL` to enable your model. The URL must be reachable from the server process or container. Backlog Bear appends `/chat/completions` and sends a non-streaming request with `response_format` set to `{"type":"json_object"}`. It uses a 60-second timeout. If supplied, the key is sent as a bearer token. Use HTTPS for remote endpoints. To run only the built-in actions, unset all model, alias and key options and recreate the service.

### LiteLLM and compatible gateways

For an existing [LiteLLM proxy](https://docs.litellm.ai/docs/proxy/user_keys), use standard `compose.yaml`. Substitute your gateway address and its model names in `.env`. The first alias is the default in this example. Every listed alias must support chat completions and JSON output.

```dotenv
BACKLOGBEAR_AI_URL=https://gateway.example.org/v1
BACKLOGBEAR_AI_MODEL=team-default
BACKLOGBEAR_AI_ALLOWED_MODELS=team-default,engineering
BACKLOGBEAR_AI_PERSONAL_KEYS=true
```

- **Shared credential** — Set `BACKLOGBEAR_AI_KEY` in your deployment environment to a restricted [virtual key](https://docs.litellm.ai/docs/proxy/virtual_keys) for the workspace. Keep the proxy administrator key out of the app. Omit `BACKLOGBEAR_AI_PERSONAL_KEYS` for shared access only.
- **Personal credential** — Opt in with `BACKLOGBEAR_AI_PERSONAL_KEYS=true`. In **Ask Backlog Bear**, click the model name below the prompt, select a model and check **Use my API key for this chat**. Check the displayed origin before entering a key. Access the app over HTTPS or local loopback. Backlog Bear sends that key as a bearer credential to the configured origin for model requests, in place of the workspace key. A rejected personal key does not trigger a retry with the workspace key.
- **Individual billing** — If each user needs their own credentials, leave the shared key unset and configure the gateway to reject anonymous requests. Enforce per-user model access, budgets and rate limits on the gateway. The model list in Backlog Bear applies to the whole workspace.

Apply changes with `docker compose up --build -d --wait`. Try *“Draft two test cases for the most recent bug”* to exercise the proxy. Built-in shortcuts need no inference. A 401 or 403 from the model calls for checking the key, gateway policy and model name. A 404 often means the API prefix or alias is wrong.

Personal keys live in the open chat's memory. Unchecking the option, choosing **New chat** or closing the panel clears the key. The browser sends it to Backlog Bear over the same connection as the prompt. Backlog Bear does not save it to workspace data, local storage, the chat transcript or audit events. Both the Backlog Bear server and the model gateway handle the key in plaintext in memory. Disable request body and authorization header logging throughout the route and review the gateway's own retention policy. Users cannot supply arbitrary model URLs.

### Network and context

For a model server on a Docker Desktop host, a typical address is `http://host.docker.internal:11434/v1` if the server listens on that port and supports the API. Use the exact model identifier installed on that host. For another container on a shared network, use its service name and internal port. Inside a container, 127.0.0.1 points back to that container.

With a configured endpoint, open-ended requests can send the following data.

- The current prompt and up to eight previous messages from the open panel
- The project and sprint names, user ID, member IDs and numbered aliases
- Up to 40 accessible issues from this project's active sprint and backlog, with issue IDs, titles, up to 240 description characters, labels, priority, type, status, points, assignee IDs and visible blocker IDs

Backlog Bear excludes attachments, comment bodies, member names and checklists from automatic model context. Users can type identifying information into any free-text field. The identifier detector can miss sensitive text. Review the model server, retention policy and prompts before use. Built-in sprint brief, dependency, workload and triage shortcuts run inside Backlog Bear. In isolated mode Backlog Bear uses the local llama.cpp endpoint with a JSON schema.

The built-in backlog triage command uses project-local examples even when a model is configured. Backlog Bear ranks up to three matching sprint issues by cosine similarity, suggests the nearest label set and requires a weighted majority for owner suggestions. It can abstain. Review skill fit and capacity before applying changes.

Model proposals support issue creation and updates. The server validates proposals against a copy of the workspace. Only the separate confirmation action can commit them, with the same validation and a revision check. The model has no tool for running commands, deleting issues, managing accounts or changing configuration.

## Backup and restore

A full SQLite backup includes project token digests. Restoring an older backup can reactivate unexpired tokens revoked after the backup. Restore with `BACKLOGBEAR_INTEGRATIONS=false` and keep the service isolated until you have reviewed and revoked affected tokens. The managed PostgreSQL restore script clears these grants.

The owner export contains readable data from all projects, including restricted issues. For a full recovery including users, sessions and attachments, back up the entire volume. Protect backups like live credentials. The following commands assume the default Compose service name and create an offline copy with a short interruption.

```sh
umask 077
backup="../backlogbear-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
docker compose stop backlogbear
docker compose run --rm -T --no-deps backlogbear tar -czf - -C /data . > "$backup"
docker compose start backlogbear
tar -tzf "$backup"
```

Keep the application version and environment configuration with the backup, stored separately from any public repository. For the native server, stop the server before copying the entire database directory including any WAL and SHM files.

Restore a trusted archive into a **fresh** Compose project and volume. Replace the example filename with the backup path. Choose an unused local port when testing alongside another deployment.

```sh
export BACKLOGBEAR_PORT=3100
docker compose -p backlogbear-restored build backlogbear
docker compose -p backlogbear-restored run --rm -T --no-deps backlogbear tar -xzf - --no-same-owner -C /data < ../backlogbear-backup-YYYYMMDD-HHMMSS.tar.gz
docker compose -p backlogbear-restored up -d
```

The service user (UID 1000) in the container needs write access to the restored files. Check ownership if your host changes numeric IDs while copying. Verify sign-in, issues and attachments on the restored service before switching traffic. Keep the old volume through verification.

## Upgrading to Backlog Bear

Backlog Bear 0.5.1 keeps the Jeeruh and Vira database format, encryption bindings, audit signatures and project URLs. The name change leaves the contents of your workspace alone. Take a verified backup first and keep your original keys and configuration.

- **Git** — In an existing checkout of the upstream repository, use `git remote set-url origin https://github.com/tcamp4/backlogbear.git`. You can leave your checkout directory in place.
- **Compose** — Before replacing your checkout, record the project name from `docker compose ls`. Stop the old stack using its original Compose file and `down` without `-v`. Keep the same project directory or set `COMPOSE_PROJECT_NAME` to the recorded name before starting Backlog Bear. The new app service is `backlogbear`. Update proxy upstreams and monitoring that refer to the old service. The SQLite volume key remains `vira-data`.
- **SQLite** — Backlog Bear automatically reuses an existing `jeeruh.sqlite` or `vira.sqlite` in the data directory. New workspaces use `backlogbear.sqlite`. Keep any WAL and SHM files alongside the database. If more than one database exists, explicitly set `BACKLOGBEAR_DB` to the intended path in the server environment.
- **Settings** — The server accepts existing `JEERUH_*` and `VIRA_*` settings including file-based secrets. Use `BACKLOGBEAR_*` for new configurations and avoid setting the same option under multiple names. Keep the existing hostname, SSO client ID, issuer, owner, group and identity network when upgrading.
- **Clients** — Existing session cookies, `X-Jeeruh` and `X-Vira` request headers and integration tokens still work. New sessions use `backlogbear` and new clients should send `X-BacklogBear`. Update the script path in MCP clients if you move the checkout. The MCP adapter also accepts the old environment names.
- **Hospital profile** — Export the original Compose project name for both deployment and backup commands. The previous defaults were `jeeruh-hospital` and `vira-hospital`. Fresh installations default to `backlogbear-hospital`. The existing PostgreSQL database and roles stay unchanged. Stage the [new images](hospital.md) before restarting.
- **Kubernetes** — The examples use a new namespace for first installs. Upgrade existing manifests in place, preserving namespace, service selectors, claims, identity settings and secrets. Update image references and use the same model alias on the server and model container.

After restarting, confirm you see the expected workspace, issues and attachments. Verify the audit chain and a backup before returning the service to users. If you see first-time setup unexpectedly, stop and check the volume and project name.

## Upgrades

Version 0.5 adds the `integration_tokens` table. SQLite and self-managed schema initialization create it automatically. With `BACKLOGBEAR_MANAGED_SCHEMA=true`, rerun the matching [provisioning step](../backend/src/db.rs) using `backlogbear provision` with database administrator credentials before starting the updated app. Decide whether to allow developer tokens before opening access to your team. Existing project setup links ending in `/setup` continue to work.

Back up first. From the same project directory, replace the source with the next release, preserve `.env` and run `docker compose up -d --build`. Check the service health and sign in. Avoid `docker compose down -v` on a live installation because it removes the data volume.

## Local AI preset

From the repository root, run `docker compose -f compose.ai.yaml up --build -d --wait`. The initial build and model download need network access. The one-shot downloader receives only the download script and its model cache. The app sees its SQLite data and the internal inference service. The model process has a read-only weight mount and uses an internal network with no published port. The app's web-facing network still permits connectivity. Use the [hardened guide](hospital.md) for an isolated environment.

The preset fixes the endpoint and allowed model name, clears external bearer credentials and defaults to redacting common identifier patterns. The supplied [Qwen model](example-model.md#local-ai-quick-start) runs on CPU with one slot and an 8,192-token context. Keep prompts concise. If a response times out, check resource pressure and the model container's health, then try a shorter request. The built-in shortcuts remain useful without inference. To change models, configure the standard deployment with an existing model server.

Formatted descriptions and comments are stored as validated editor documents alongside a plain-text projection. Search and AI use plain descriptions. Mentions and watched-issue updates appear inside Backlog Bear. Owners can clone issues. Subtasks are one level deep, with the parent selected at creation. Remove child issues before deleting their parent. History draws from the 600 most recent workspace events. The signed server audit is separate.
