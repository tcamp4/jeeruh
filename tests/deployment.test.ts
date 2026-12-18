import { test } from 'node:test'
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { environment, sqlitePath } from '../server/environment.ts'
import { settings } from '../server/security.ts'
import assert from 'node:assert/strict'
import { parse, parseAllDocuments } from 'yaml'

test('legacy settings still select the same keys, policy and AI endpoint', () => {
  const legacy = {
    VIRA_AI_URL: 'http://model:8080/v1',
    VIRA_AI_MODEL: 'local',
    VIRA_HARDENED: 'true',
    VIRA_AI_ALLOWED_MODELS: 'local',
    VIRA_DATA_KEY: '1'.repeat(64),
    VIRA_AUDIT_KEY: '2'.repeat(64),
    VIRA_SETUP_TOKEN: '3'.repeat(32),
  }
  const current = Object.fromEntries(
    Object.entries(legacy).map(([k, v]) => [k.replace('VIRA_', 'BACKLOGBEAR_'), v]),
  )
  const previous = Object.fromEntries(
    Object.entries(legacy).map(([k, v]) => [k.replace('VIRA_', 'JEERUH_'), v]),
  )
  assert.deepEqual(settings(legacy), settings(current))
  assert.deepEqual(settings(previous), settings(current))
  assert.throws(() => settings({ ...previous, BACKLOGBEAR_HARDENED: 'false' }), /Conflicting settings/)
  assert.throws(() => settings({ ...previous, VIRA_HARDENED: 'false' }), /Conflicting settings/)
  assert.throws(() => settings({ ...legacy, BACKLOGBEAR_HARDENED: 'false' }), /Conflicting settings/)
  assert.throws(() => settings({ ...current, VIRA_AUDIT_KEY_FILE: 'file' }), /only one source/)
})

for (const name of ['jeeruh', 'vira']) {
  test('SQLite upgrades reuse ' + name + '.sqlite and refuse ambiguous workspaces', (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'backlogbear-upgrade-'))
    t.after(() => rmSync(directory, { recursive: true }))
    const env = environment({ [name.toUpperCase() + '_DATA_DIR']: directory })
    const legacy = resolve(directory, name + '.sqlite'),
      fresh = resolve(directory, 'backlogbear.sqlite')
    assert.equal(sqlitePath(env), fresh)
    writeFileSync(legacy, '')
    assert.equal(sqlitePath(env), legacy)
    writeFileSync(fresh, '')
    assert.throws(() => sqlitePath(env), /BACKLOGBEAR_DB/)
    assert.equal(sqlitePath(environment({ ...env, [name.toUpperCase() + '_DB']: legacy })), legacy)
  })
}

test('only the TLS gateway is published, application and inference stay on internal networks', () => {
  const stack = parse(readFileSync('compose.hospital.yaml', 'utf8'), { merge: true })
  for (const [name, s] of Object.entries(stack.services)) {
    const service = s as { pull_policy: string; networks: string[]; ports?: string[]; secrets?: string[] }
    assert.equal(service.pull_policy, 'never')
    if (name === 'edge') continue
    assert.equal(service.ports, undefined)
    for (const net of service.networks) assert.equal(stack.networks[net].internal, true)
  }
  assert.deepEqual(stack.services.model.networks, ['inference'])
  assert.deepEqual(stack.services.backup.secrets, ['backup'])
  assert.ok(!stack.services.backlogbear.secrets.includes('admin-url'))
  assert.equal(stack.services.backlogbear.environment.BACKLOGBEAR_HARDENED, 'true')
  assert.ok(stack.services.model.command.includes('--offline'))
  assert.equal(stack.services.model.secrets, undefined)
})
test('Kubernetes uses default deny, preloaded images and restricted pods without API tokens', () => {
  const docs = readdirSync('deploy/k8s').flatMap((f) =>
    parseAllDocuments(readFileSync('deploy/k8s/' + f, 'utf8')).map((d) => {
      assert.deepEqual(d.errors, [])
      return d.toJS()
    }),
  )
  assert.ok(
    docs.some(
      (d) =>
        d.kind === 'NetworkPolicy' &&
        d.metadata.name === 'deny-by-default' &&
        !d.spec.ingress &&
        !d.spec.egress &&
        d.spec.policyTypes.length === 2 &&
        Object.keys(d.spec.podSelector).length === 0,
    ),
  )
  for (const doc of docs) {
    if (doc.kind === 'Namespace') continue
    assert.equal(doc.metadata.namespace, 'backlogbear')
    if (doc.kind === 'Service') assert.equal(doc.spec.type ?? 'ClusterIP', 'ClusterIP')
    const pod =
      doc.kind === 'Pod' ? doc.spec : (doc.spec.template?.spec ?? doc.spec.jobTemplate?.spec.template.spec)
    if (!pod) continue
    assert.equal(pod.automountServiceAccountToken, false)
    assert.equal(pod.securityContext.runAsNonRoot, true)
    for (const ctr of [...pod.containers, ...(pod.initContainers ?? [])]) {
      assert.equal(ctr.imagePullPolicy, 'Never')
      assert.equal(ctr.securityContext.allowPrivilegeEscalation, false)
      assert.equal(ctr.securityContext.readOnlyRootFilesystem, true)
      assert.deepEqual(ctr.securityContext.capabilities.drop, ['ALL'])
    }
  }
})

test('quick start isolates the model and never mounts workspace data in the downloader', () => {
  const stack = parse(readFileSync('compose.ai.yaml', 'utf8'), { merge: true })
  assert.equal(stack.networks.inference.internal, true)
  assert.deepEqual(stack.services.model.networks, ['inference'])
  assert.equal(stack.services.model.ports, undefined)
  assert.equal(stack.services.model.healthcheck.test[0], 'CMD')
  assert.ok(stack.services.model.command.includes('--offline'))
  assert.equal(stack.services.backlogbear.environment.BACKLOGBEAR_AIR_GAP, 'true')
  assert.equal(stack.services.backlogbear.environment.BACKLOGBEAR_AI_KEY, '')
  assert.deepEqual(stack.services.weights.volumes, [
    './scripts/fetch-quickstart-model.sh:/fetch.sh:ro',
    'model-weights:/weights',
  ])
  assert.deepEqual(stack.services.model.volumes, ['model-weights:/weights:ro'])
  assert.match(readFileSync('scripts/fetch-quickstart-model.sh', 'utf8'), /digest=[0-9a-f]{64}\n/)
})
