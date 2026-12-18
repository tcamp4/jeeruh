# Run Backlog Bear inside a hospital network

This is an installation and evaluation guide for Backlog Bear 0.5.1. Use synthetic tasks first. Complete the [security and privacy review](hipaa.md) with the hospital before handling patient information. A hospital can operate the whole stack without a hosted model, a cloud account, outbound internet or vendor access.

The deployment uses one Backlog Bear server, PostgreSQL 17, [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) with local GGUF weights, Caddy with a locally supplied certificate, and [age](https://github.com/FiloSottile/age) for backups. Docker Engine with Compose v2 or later, OpenSSL, a POSIX shell and a SHA-256 utility are sufficient on the destination. Images run on Linux. An internal Kubernetes alternative is [documented separately](kubernetes.md).

For an existing installation, read the [rename and upgrade guide](self-hosting.md#upgrading-to-backlog-bear) before changing the Compose project or staging images.

## 1. Build on a connected staging host

Use the same CPU architecture as the destination. For an x86-64 server, run the staging commands on a Linux x86-64 build host. For an ARM64 server, use an ARM64 host. Keep the build host free of hospital records and runtime secrets. Review the lockfile, image digests, upstream licenses, scan results and any local changes before importing artifacts. The build requires access to container registries, npm and Debian packages. Production startup uses local images only.

```sh
sh scripts/stage.sh
sh scripts/fetch-example-model.sh
sh scripts/bundle.sh ../backlogbear-offline
```

The second command is optional if you supply your own model as described below. The third creates a **new** directory with `images.tar`, `model.gguf` and `SHA256SUMS`. Carry the matching source release, model license and notices separately. Authenticate the manifest through an independent trusted channel or sign it under your organization's release process. A checksum transferred alongside untrusted files cannot establish provenance. Only the build host uses the download scripts. Keep the source release and hashes with the change record.

### Choose a model

The example is the Apache-2.0 [SmolLM2 360M Instruct model](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct) in a [community GGUF quantization](https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF/tree/main). The script pins the revision and verifies SHA-256. See the [model provenance and license](example-model.md). This small CPU model tests the installation. Expect limited reasoning, incomplete answers and possible invalid proposals.

For team use, select a legally approved local instruction model compatible with the pinned llama.cpp server, 8,192 tokens of context and structured JSON generation. Review accuracy, memory, latency, redistribution terms and provenance. Place the vetted file at `private/model/model.gguf` on the staging host before bundling. The internal model alias stays `backlogbear-local`. Keep model weights and the inference image under change control. The alias allowlist does not attest to the bytes on disk.

## 2. Prepare a clean offline host

From the extracted source directory, with the bundle in the neighboring directory, verify the trusted manifest, load the images and create local secrets.

```sh
(cd ../backlogbear-offline && sha256sum -c SHA256SUMS)
docker image load -i ../backlogbear-offline/images.tar
sh scripts/init-hospital.sh
install -m 0644 ../backlogbear-offline/model.gguf private/model/model.gguf
```

On macOS use `shasum -a 256 -c SHA256SUMS`. On a single connected evaluation machine you can skip export and import and run initialization after staging the images and weights.

The initializer creates separate data and audit keys, a bootstrap token, three database credentials and a 30-day localhost certificate. Each randomly generated value is retained on a rerun. The script derives the two connection files from the database passwords. Compose mounts individual files read-only into processes with different UIDs. **Keep `private` and `private/keys` at mode 0700** since the files inside are readable by these UIDs. Use a protected, encrypted host volume and a secret manager for real deployments. Never make these directories available to a web server or build context. Escrow the original data and audit keys separately from backups. Losing them prevents recovery. Automatic data rekeying and plaintext database conversion are unavailable.

## 3. Configure the boundary

- Replace `private/keys/tls.crt` and `tls.key` with an internal CA certificate chain and matching key before team access. Install the trusted root on clients. Use an internal DNS name. Set `BACKLOGBEAR_BIND` to the specific private interface and `BACKLOGBEAR_PORT` to the approved HTTPS port. The evaluation default is `127.0.0.1:8443`. Keep this directory separate from the standard profile and its `.env`.
- Allow inbound HTTPS only from managed clients or the hospital ingress. Deny external egress for the host, Docker networks, DNS resolvers and proxy. Restrict access to Docker, including host networking and the socket. Use internal DNS and time synchronization. Verify firewall and DNS logs during sign-in, inference and backup. Test that public destinations are unreachable under the actual site policy.
- Backlog Bear, PostgreSQL and llama.cpp use [internal Compose networks](https://docs.docker.com/reference/compose-file/networks/). The gateway has a front network for the published port. Its host firewall still matters. The gateway terminates HTTPS. The sample uses cleartext application protocols on private single-host links. Protect these links and add authenticated transport encryption before crossing trust boundaries.
- The server restricts isolated inference to `http://model:8080/v1` or loopback at the same port and path. It rejects redirects and requires an allowed model name. Isolated PostgreSQL hosts are `postgres` or loopback. Cloud services, telemetry and automatic weight downloads are unnecessary. A managed firewall enforces the physical network boundary.
- Choose **local accounts** or [single sign-on](identity.md) before the first startup. Use the SSO override for every SSO startup. Keep one application replica. Login flow state and rate limits live in memory.

## 4. Start and verify local accounts

```sh
docker compose -f compose.hospital.yaml up -d --wait --wait-timeout 300
docker compose -f compose.hospital.yaml ps -a
curl --cacert private/keys/tls.crt https://localhost:8443/api/health
```

The provisioning container should exit successfully. It sets up the schema, limits the application database role and grants the backup role read access. Only Caddy publishes a port. The sample health check assumes the original local test certificate. Verify its fingerprint through a trusted channel before using it for evaluation.

Open [Backlog Bear on localhost](https://localhost:8443). Retrieve `private/keys/setup` through a secure channel. The first owner enters this token once, chooses credentials and enrolls a time-based authenticator. The QR code is generated locally. Do not screenshot the QR code or share a factor. Protect recovery material with approved custodians. The local login flow has no self-service password or authenticator recovery. Prefer hospital-managed identity for staff lifecycle and recovery.

1. In **Settings → Security & audit**, confirm MFA, PostgreSQL, encryption, internal inference and blocking. A hardened session expires after 15 idle minutes or eight hours total. A server override can set `BACKLOGBEAR_IDLE_MINUTES` from 1 to 30.
2. Invite a synthetic second account. A link works once for 48 hours. New hardened projects start with no member access. Grant Viewer or Editor in **⋯ → Project access** beside the project's name. Confirm restricted issues, attached files, activity, search and model context respect that scope. Owners always see everything. A single workspace shares a member directory among people with projects in common.
3. In **Ask Backlog Bear**, ask an open-ended question about a synthetic issue. Inspect the reply and the `agent.reply` audit event. Test a synthetic MRN and expect an HTTP 422 before model dispatch. Built-in planning shortcuts work without calling the model. Confirm a proposal has no effect until an editor approves it.
4. Test idle sign-out, a denied export, account removal, a signed audit export and a full restore. Record measured recovery time. Keep deployment and model evaluation evidence.

## AI privacy

The hardened profile fixes the local model endpoint and disables personal inference keys, developer tokens, HTTP project tools and MCP. Keep the standard deployment's gateway and integration examples separate from this installation.

The hardened default `BACKLOGBEAR_AI_PRIVACY=block` rejects common identifier patterns in model-bound text. `redact` substitutes detected matches. The hardened profile rejects `off`. These checks can miss names, free text and uncommon formats, and can overblock harmless dates. The filter does not sanitize saved issues, attachments or downloads. The built-in algorithms run on authorized data within the app. Review [exact context fields](self-hosting.md#model-configuration-and-data-flow). Model requests are scoped to the caller and recent context. Backlog Bear stores no chat transcript on the server. Keep prompt logging disabled across proxies, inference and monitoring tools. This is a project planning tool. Exclude clinical advice and patient-care decisions.

## Storage and audit

Backlog Bear encrypts the workspace, names and emails, attachment bytes, local authenticator secrets and pending enrollment secrets with AES-256-GCM. Lookup values use keyed digests for encrypted emails. Login secrets are hashed. The database also retains metadata such as user and issue IDs, timestamps, access changes, audit events, authentication hashes and file types. Protect the database, disks, process memory, crash dumps and key files accordingly.

The owner can export the audit chain from **Settings → Security & audit**. Snapshot reads log which issues were delivered to the browser. Opening an already delivered card does not create a second server read. Audit entries cover sign-in, MFA, denials, access changes, issue activity, file transfers, exports and AI requests and replies. Event records omit issue bodies, passwords and prompt text. The short activity inbox is separate.

The application role can insert and read audit records. PostgreSQL triggers reject edits, deletes and truncation. An HMAC-SHA256 chain is checked on startup and audit reads. A privileged database administrator could remove a suffix. Anyone controlling both the server and keys could forge records. Arrange independent, append-only retention and alerts on missing exports. Store exports and trusted checkpoints on independently administered write-once storage. Use a protected verification host with Node.js 24.

```sh
export BACKLOGBEAR_AUDIT_KEY_FILE=/secure/backlogbear/audit
node scripts/verify-audit.mjs first.json > first.checkpoint
node scripts/verify-audit.mjs next.json first.checkpoint > next.checkpoint
```

Keep checkpoints immutable. Investigate discrepancies before promotion or recovery. The UI shows 100 recent events. Full verification and exports currently read the entire audit history, so monitor growth and memory.

## Encrypted backup and recovery

Generate a distinct age identity on a **separate recovery workstation** with the staged backup image. Store the private identity offline and give only the printed public recipient to the backup scheduler.

```sh
umask 077
docker run --rm --network none backlogbear-backup:0.5.1 keygen > recovery.agekey
```

On the Backlog Bear host, set `AGE_RECIPIENT` to that public `age1…` string. If you chose another Compose project, export its `COMPOSE_PROJECT_NAME`. Schedule `sh scripts/backup.sh` with the project directory as its working directory. The script streams a PostgreSQL [custom dump](https://www.postgresql.org/docs/current/app-pgdump.html) through age to `private/backups/*.dump.age`. Move successful archives to independent protected storage. Alert on failures, stale or incomplete files and low space. Apply your retention policy. Back up model artifacts, deployment settings, identity infrastructure and encryption keys separately. JSON exports are plaintext and omit authentication and attachments.

Perform drills on an isolated recovery host with matching images and weights. Initialize a clean deployment directory. Restore the **original** data and audit keys, preserve their permissions and ensure database credentials agree with the two connection files. On a recovery host only, mount the age identity and selected archive from protected media. The helper needs room for a temporary encrypted archive copy.

```sh
export RECOVERY_PROJECT=backlogbear-rehearsal
export RECOVERY_KEY_FILE=/secure/recovery.agekey
export ARCHIVE=/secure/backlogbear.dump.age
sh scripts/restore.sh
BACKLOGBEAR_PORT=9443 docker compose -p "$RECOVERY_PROJECT" -f compose.hospital.yaml up -d --wait --wait-timeout 300
```

Use the SSO override as well for an SSO installation, with matching origin and callback configuration. The helper refuses an existing project or populated database, authenticates the encrypted archive before import, restores as an administrator and clears sessions, invitations and pending challenges. Remove recovery credentials from the host after the drill. Confirm MFA, representative issues, attachments, access rules and the audit chain. Compare against the last independently archived checkpoint at or before the backup. Reconcile later changes before routing traffic.

## Maintenance

Test updates on an isolated restore. Stage, authenticate and import replacement images on the target architecture. Keep the same Compose project, volume and secret mounts. Rerun the startup command with the reviewed manifests. Verify the database job, sign-in, permissions, model, audit and backup. Preserve a recovery path to the previous version. Never remove live data volumes during an upgrade. The supplied stack is single-host and single-replica. Agree on availability targets and load-test with realistic synthetic workloads before production.
