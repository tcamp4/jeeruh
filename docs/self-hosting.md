# Operating Vira

This guide covers the **standard** profile. For an isolated installation, follow the [hospital guide](hospital.md) from the start. Use separate databases and deployment directories for different profiles.

## Deployment

Run one instance per workspace. The production image runs Node.js as the unprivileged node user with a read-only application filesystem. The writable data directory is mounted at `/data`. The Compose project name determines the volume name. Keep it stable across updates. The health endpoint is `GET /api/health`.

Run `docker compose up -d --build` from the directory containing `compose.yaml`. Check startup with `docker compose ps` and `docker compose logs --tail=80 vira`. The app serves the SPA and its API at the root of the same origin. Create the first account on loopback before exposing the service.

Set options in a local `.env` file or supply them through your deployment system. Recreate the service after configuration changes. Leave the file out of source control.

| Variable | Default | Purpose |
| --- | --- | --- |
| VIRA_BIND | 127.0.0.1 | Host interface for the published Docker port |
| VIRA_PORT | 3000 | Docker host port |
| VIRA_SECURE_COOKIE | false | Set to true for sessions over HTTPS |
| VIRA_AI_URL | empty | Chat API base including its prefix |
| VIRA_AI_MODEL | empty | Model identifier served by that API |
| VIRA_AI_PRIVACY | redact | Filter common identifiers in requests sent to the model. Options are redact, block and off. |
| VIRA_AI_KEY | empty | Optional bearer token held on the server |
| HOST | 127.0.0.1 | Native Node listen address |
| PORT | 3000 | Native production port. Development defaults to 5173 |
| VIRA_DB | data/vira.sqlite | Native production SQLite path. Docker uses /data/vira.sqlite |
| VIRA_DEMO | true in development | Set false to use accounts when developing. Production always disables demo access |

For a team deployment, terminate TLS at your reverse proxy. For example, a Caddy instance on the same host can proxy the default loopback port.

```caddyfile
vira.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Replace the domain with one pointing to that server. Set `VIRA_SECURE_COOKIE=true`, recreate Vira and access it through the HTTPS domain. Generate invite links from the address your team can reach. If your proxy runs in another container, use a common private network and proxy to `vira:3000`. Allow 4 MiB plus 8 KiB of multipart overhead per file request and a model response time of at least 60 seconds. The built-in request limits use the direct peer address, so a proxy can share one limit across clients.

## Accounts and data

The first local account owns the workspace. Standard projects grant members editor access by default. Owners set a project default and per-member overrides in **Settings → Project access**. Viewers can read, editors can also create, update and comment. Only owners manage projects, sprints, membership, deletion, access, exports and audit history. Owners can restrict an issue to selected project members. Owners always retain access. Issue permissions apply to comments and attachments. Removing a member ends their sessions and clears their assignments. Their comments remain. Revoke active invitations separately. Each invitation works once for 48 hours. Vira sends no email.

Local passwords use scrypt with random salts. Vira stores digests of session and invitation tokens. Standard sessions expire after 14 days or one hour of inactivity. The most recent 600 activity entries drive the inbox. Calendar days use UTC. Archive audit exports independently. The standard install stores its automatically generated audit key in the database, which provides limited assurance against database administrators.

Each issue can have a JPEG, PNG or WebP cover and up to ten supporting files. Each file may be up to 4 MiB. Supporting files can be PDF, JPEG, PNG, WebP or UTF-8 TXT and LOG. Vira checks the file extension and content format. It has no built-in malware scanner. Review the file policy with your team, plan storage for uploads and test your scanning process before accepting untrusted files.

Owners can [import and export CSV](jira.md#mapping-and-omissions). Protect these plaintext copies separately. Shared filters expose the query text to project members. Results always use the viewer's access. Private filters belong to the creator.

The server reads a versioned workspace document, scopes each response to the caller and serializes writes. A full refresh includes all issues the user can see, excluding attachment bytes. Clients poll every 12 seconds while visible. Reopen stale forms after an HTTP 409. Use a local filesystem with SQLite locking and one application process. PostgreSQL uses the same document model. Large installations should benchmark contention, memory, audit growth and recovery.

Native Node can use `DATABASE_URL_FILE` with a PostgreSQL connection URL. A new encrypted installation can set `VIRA_DATA_KEY_FILE` and `VIRA_AUDIT_KEY_FILE` to separate files containing 64 random hexadecimal characters each. `VIRA_REQUIRE_MFA=true` requires a data key for local accounts. Enabling encryption on an existing plaintext database requires a separate migration. The server refuses mismatched keys. See [hospital deployment](hospital.md) for a complete working configuration.

## Model configuration and data flow

Set both `VIRA_AI_URL` and `VIRA_AI_MODEL` to enable your model. The URL must be reachable from the server process or container. Vira appends `/chat/completions` and sends a non-streaming request with `response_format` set to `{"type":"json_object"}`. It uses a 60-second timeout. If supplied, the key is sent as a bearer token. Use HTTPS for remote endpoints. To switch back to local mode, clear both variables and the key and restart the service.

For a model server on a Docker Desktop host, a typical address is `http://host.docker.internal:11434/v1` if the server listens on that port and supports the API. Use the exact model identifier installed on that host. For another container on a shared network, use its service name and internal port. Inside a container, 127.0.0.1 points back to that container.

With a configured endpoint, open-ended requests can send the following data.

- The current prompt and up to eight previous messages from the open panel
- The project and sprint names, user ID, member IDs and numbered aliases
- Up to 40 accessible issues from this project's active sprint and backlog, with issue IDs, titles, up to 240 description characters, labels, priority, type, status, points, assignee IDs and visible blocker IDs

Vira excludes attachments, comment bodies, member names and checklists from automatic model context. Users can type identifying information into any free-text field. The identifier detector can miss sensitive text. Review the model server, retention policy and prompts before use. Built-in sprint brief, dependency, workload and triage shortcuts run inside Vira. In isolated mode Vira uses the local llama.cpp endpoint with a JSON schema.

The built-in backlog triage command uses project-local examples even when a model is configured. Vira ranks up to three matching sprint issues by cosine similarity, suggests the nearest label set and requires a weighted majority for owner suggestions. It can abstain. Review skill fit and capacity before applying changes.

Model proposals support issue creation and updates. The server validates proposals against a copy of the workspace. Only the separate confirmation action can commit them, with the same validation and a revision check. The model has no tool for running commands, deleting issues, managing accounts or changing configuration.

## Backup and restore

The owner export contains readable data from all projects, including restricted issues. For a full recovery including users, sessions and attachments, back up the entire volume. Protect backups like live credentials. The following commands assume the default Compose service name and create an offline copy with a short interruption.

```sh
umask 077
backup="../vira-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
docker compose stop vira
docker compose run --rm -T --no-deps vira tar -czf - -C /data . > "$backup"
docker compose start vira
tar -tzf "$backup"
```

Keep the application version and environment configuration with the backup, stored separately from any public repository. For native Node, stop the server before copying the entire database directory including any WAL and SHM files.

Restore a trusted archive into a **fresh** Compose project and volume. Replace the example filename with the backup path. Choose an unused local port when testing alongside another deployment.

```sh
export VIRA_PORT=3100
docker compose -p vira-restored build vira
docker compose -p vira-restored run --rm -T --no-deps vira tar -xzf - --no-same-owner -C /data < ../vira-backup-YYYYMMDD-HHMMSS.tar.gz
docker compose -p vira-restored up -d
```

The node user in the container needs write access to the restored files. Check ownership if your host changes numeric IDs while copying. Verify sign-in, issues and attachments on the restored service before switching traffic. Keep the old volume through verification.

## Upgrades

Back up first. From the same project directory, replace the source with the next release, preserve `.env` and run `docker compose up -d --build`. Check the service health and sign in. Avoid `docker compose down -v` on a live installation because it removes the data volume.

## Local AI preset

From the repository root, run `docker compose -f compose.ai.yaml up --build -d --wait`. The initial build and model download need network access. The one-shot downloader receives only the download script and its model cache. The app sees its SQLite data and the internal inference service. The model process has a read-only weight mount and uses an internal network with no published port. The app's web-facing network still permits connectivity. Use the [hardened guide](hospital.md) for an isolated environment.

The preset fixes the endpoint and allowed model name, clears external bearer credentials and defaults to redacting common identifier patterns. The supplied [Qwen model](example-model.md#local-ai-quick-start) runs on CPU with one slot and an 8,192-token context. Keep prompts concise. If a response times out, check resource pressure and the model container's health, then try a shorter request. The built-in shortcuts remain useful without inference. To change models, configure the standard deployment with an existing model server.

Formatted descriptions and comments are stored as validated editor documents alongside a plain-text projection. Search and AI use plain descriptions. Mentions and watched-issue updates appear inside Vira. Owners can clone issues. Subtasks are one level deep, with the parent selected at creation. Remove child issues before deleting their parent. History draws from the 600 most recent workspace events. The signed server audit is separate.
