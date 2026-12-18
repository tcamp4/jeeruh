# Private Kubernetes installation

The manifests under [deploy/k8s](../deploy/k8s) describe a single workspace with PostgreSQL, Backlog Bear, llama.cpp, an internal TLS ingress and encrypted nightly backups. This is a starting point for a hospital platform team. Validate the manifests and network behavior on a dedicated nonproduction cluster with synthetic data.

For an existing cluster, follow the [rename and upgrade guide](self-hosting.md#upgrading-to-backlog-bear) before applying these examples.

## Review before applying

- Use a dedicated namespace with [restricted Pod Security admission](https://kubernetes.io/docs/concepts/security/pod-security-standards/), encrypted Kubernetes Secrets and volumes, minimal administrator access and audited changes. Anyone who can launch arbitrary pods in the namespace can potentially read mounted credentials or assert trusted labels. The sample workloads do not mount service account tokens.
- Use a CNI that enforces [NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/). The policies deny incoming and outgoing connections by default. Database clients may use cluster DNS and PostgreSQL. Only Backlog Bear can reach the model and only the selected ingress controller can reach Backlog Bear. Verify the actual controller namespace and labels, CNI behavior and DNS configuration. Deny internet access and external DNS forwarding at the network boundary, including for nodes and controllers.
- The sample uses cleartext cluster-internal connections. Use an encrypted pod network or authenticated transport between nodes and protect the ingress-to-backend path. Require HTTPS, an internal CA certificate, secure headers and adequate request limits and timeouts at the ingress. Restrict access to monitoring, dumps, API logs and container logs.
- Update `internal`, `internal-ingress`, the controller selector and both occurrences of `backlogbear.hospital.test` for the site's private ingress class and hostname. Use an internal-only gateway. Check that ordinary clients cannot access the service, database or model directly.
- Select encrypted storage classes, volume capacity, snapshots, resource limits and scheduling for the chosen hardware. The sample expects a default storage class with filesystem volumes and group permissions. The database and model are single replicas. Use an isolated recovery plan and test resource pressure, including during full audit verification.
- Stage the [offline bundle and secrets](hospital.md) on a secured administrator workstation. Preload its images under the exact tagged names on every eligible node using your container runtime. The manifests use `imagePullPolicy: Never`. Deploy one architecture at a time. Use a supported Kubernetes version with CronJob time zones. Environment-specific changes should be reviewed and versioned without secrets.

## First install

Supply an explicit context, trusted model SHA-256 and the public recipient of the separately held recovery key. Substitute actual values. Run the commands from the source root with the original `private/keys` layout and approved `private/model/model.gguf`. Replace the localhost test certificate first.

```sh
export BACKLOGBEAR_CONTEXT=hospital-evaluation
export MODEL_SHA256=replace-with-64-hex-characters
export AGE_RECIPIENT=age1replace-with-the-public-recipient
kubectl --context "$BACKLOGBEAR_CONTEXT" apply -f deploy/k8s/base.yaml
sh scripts/setup-kubernetes.sh
kubectl --context "$BACKLOGBEAR_CONTEXT" apply -f deploy/k8s/postgres.yaml
kubectl --context "$BACKLOGBEAR_CONTEXT" -n backlogbear wait --for=condition=complete job/provision --timeout=10m
kubectl --context "$BACKLOGBEAR_CONTEXT" apply -f deploy/k8s/app.yaml
kubectl --context "$BACKLOGBEAR_CONTEXT" -n backlogbear rollout status deployment/model --timeout=10m
kubectl --context "$BACKLOGBEAR_CONTEXT" -n backlogbear rollout status deployment/backlogbear --timeout=10m
kubectl --context "$BACKLOGBEAR_CONTEXT" apply -f deploy/k8s/backup.yaml
```

The setup script creates credentials once, copies weights into a temporary network-isolated loader pod, checks their digest and removes that pod. The inference deployment verifies the file again at startup. If setup is interrupted, inspect existing objects and continue only the incomplete steps. Never overwrite active keys. Wait for the provisioning job before starting the app. Its administrative credentials are unavailable to the runtime. On upgrades, rerun provisioning as a fresh, reviewed Job when a schema change is needed.

The sample uses local accounts with mandatory two-factor sign-in. For [hospital SSO](identity.md), configure the `backlogbear` container with the same OIDC variables as the Compose override before first startup. Mount its own secret containing `oidc-client` and `idp-ca.pem` read-only, set `BACKLOGBEAR_OIDC_CLIENT_SECRET_FILE` and `NODE_EXTRA_CA_CERTS` to their paths, and allow TCP egress only to the trusted in-cluster issuer using namespace and pod selectors. Verify the actual target port after service translation. Keep the model isolated.

## Acceptance and recovery

Verify the [application acceptance checks](hospital.md#4-start-and-verify-local-accounts), NetworkPolicy enforcement and the absence of public egress using the site's approved tools. Simulate identity and model outages. Check that built-in planning and issue access remain available to active users if inference is down.

The CronJob runs daily at 02:15 UTC. It uses a read-only database account and writes age-encrypted archives to the `backups` PVC. Schedule a first drill immediately.

```sh
kubectl --context "$BACKLOGBEAR_CONTEXT" -n backlogbear create job --from=cronjob/backup backup-drill
kubectl --context "$BACKLOGBEAR_CONTEXT" -n backlogbear wait --for=condition=complete job/backup-drill --timeout=30m
```

Arrange an independent, monitored copy of completed archives outside the cluster and a retention policy. Keep age identities outside routine workloads. An archive and the original data and audit keys can be verified with the [isolated PostgreSQL recovery procedure](hospital.md#encrypted-backup-and-recovery). For recovery onto a new cluster, restore the authenticated dump to an empty PostgreSQL 17 database before running provisioning. Use the same restore script as the backup image, with the reviewed temporary recovery mounts. Recreate the application roles with the provisioning Job. Restore the original encryption and audit keys. Before traffic cutover verify that no prior sessions, pending challenges or invites remain and compare audit evidence with independently archived checkpoints.
