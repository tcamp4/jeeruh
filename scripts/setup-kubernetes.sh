#!/bin/sh
# First installation only, after reviewing and applying deploy/k8s/base.yaml.
set -eu
BACKLOGBEAR_CONTEXT="${BACKLOGBEAR_CONTEXT:-${JEERUH_CONTEXT:-${VIRA_CONTEXT:?Name the dedicated Kubernetes context}}}"
: "${AGE_RECIPIENT:?Set the age public recipient}"
: "${MODEL_SHA256:?Set the approved model digest}"
case "$AGE_RECIPIENT" in age1*) ;; *) echo 'Expected an age public recipient' >&2; exit 1;; esac
printf '%s\n' "$MODEL_SHA256" | grep -Eq '^[0-9a-f]{64}$'
for file in application postgres backup data audit setup admin-url database-url tls.crt tls.key; do
  test -s "private/keys/$file" || { echo "Missing private/keys/$file" >&2; exit 1; }
done
test -s private/model/model.gguf
k() {
  kubectl --context "$BACKLOGBEAR_CONTEXT" -n backlogbear "$@"
}
k create secret generic postgres-auth --from-file=private/keys/postgres
k create secret generic backup-auth --from-file=private/keys/backup
k create secret generic provision-auth --from-file=private/keys/admin-url --from-file=private/keys/application --from-file=private/keys/backup
k create secret generic backlogbear-runtime --from-file=private/keys/database-url --from-file=private/keys/setup --from-file=private/keys/data --from-file=private/keys/audit
k create secret tls backlogbear-tls --cert=private/keys/tls.crt --key=private/keys/tls.key
k create configmap backup-recipient --from-literal=recipient="$AGE_RECIPIENT"
k create configmap model-digest --from-literal=sha256sum="$MODEL_SHA256  /weights/model.gguf"
k create -f deploy/k8s/loader.yaml
k wait --for=condition=Ready --timeout=5m pod/load-model
k exec -i load-model -- sh -ec 'cat > /weights/model.gguf' < private/model/model.gguf
printf '%s  /weights/model.gguf\n' "$MODEL_SHA256" | k exec -i load-model -- sha256sum -c -
k delete pod load-model --wait=true
