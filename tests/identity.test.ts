import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign, createHash } from 'node:crypto'
import { provider, identity } from '../server/oidc.ts'
import { Store } from '../server/store.ts'
import { settings } from '../server/security.ts'

const sso = {
  issuer: 'https://id.hospital.test/realms/staff',
  client: 'backlogbear',
  clientSecret: 'test-client',
  group: '/backlogbear',
  acr: '2',
  owner: 'owner-sub',
  origin: 'https://backlogbear.hospital.test',
}
const claims = {
  email: 'staff@example.test',
  email_verified: true,
  name: 'Test',
  groups: ['/backlogbear'],
  acr: '2',
  sub: 'owner-sub',
}
test('OIDC requires a verified identity, explicit group, approved issuer and MFA assurance', () => {
  const auth = {
    BACKLOGBEAR_AIR_GAP: 'true',
    BACKLOGBEAR_AUTH: 'oidc',
    BACKLOGBEAR_REQUIRE_MFA: 'true',
    BACKLOGBEAR_OIDC_ISSUER: sso.issuer,
    BACKLOGBEAR_OIDC_CLIENT_ID: sso.client,
    BACKLOGBEAR_OIDC_CLIENT_SECRET: sso.clientSecret,
    BACKLOGBEAR_ORIGIN: sso.origin,
    BACKLOGBEAR_OWNER_SUB: sso.owner,
    BACKLOGBEAR_OIDC_GROUP: sso.group,
    BACKLOGBEAR_OIDC_ACR: sso.acr,
  }
  assert.throws(() => settings(auth))
  assert.deepEqual(
    settings({ ...auth, BACKLOGBEAR_IDP_ALLOWED_ORIGIN: 'https://id.hospital.test' }).policy.sso,
    sso,
  )
  for (const invalid of [
    { groups: [] },
    { email_verified: false },
    { acr: '1' },
    { sub: '' },
    { email: 'bad' },
  ]) {
    assert.throws(() => identity({ ...claims, ...invalid }, sso))
  }
})

test('OIDC checks PKCE, nonce, state, signature and one-use browser binding', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' }
  let parameters = new URLSearchParams()
  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  const issuer = sso.issuer
  const idp = await provider(sso, async (url, opts) => {
    if (String(url) === issuer + '/.well-known/openid-configuration')
      return Response.json({
        issuer,
        authorization_endpoint: issuer + '/auth',
        token_endpoint: issuer + '/token',
        jwks_uri: issuer + '/jwks',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
      })
    if (String(url) === issuer + '/jwks') return Response.json({ keys: [jwk] })
    assert.equal(String(url), issuer + '/token')
    const request = new URLSearchParams(String(opts?.body))
    const challenge = createHash('sha256').update(request.get('code_verifier')!).digest('base64url')
    assert.equal(challenge, parameters.get('code_challenge'))
    const now = Math.floor(Date.now() / 1000)
    const payload = {
      ...claims,
      iss: issuer,
      aud: sso.client,
      exp: now + 300,
      iat: now,
      nonce: parameters.get('nonce'),
    }
    if (request.get('code') === 'badNonce') payload.nonce = 'wrong'
    const data = encode({ alg: 'RS256', kid: 'test' }) + '.' + encode(payload)
    const signature = sign('sha256', Buffer.from(data), privateKey).toString('base64url')
    const token = data + '.' + (request.get('code') === 'badSignature' ? 'fake' : signature)
    return Response.json({ token_type: 'Bearer', access_token: 'opaque', id_token: token })
  })
  for (const code of ['ok', 'badState', 'badNonce', 'badSignature']) {
    const { url, handle } = await idp.start()
    parameters = new URL(url).searchParams
    assert.equal(parameters.get('acr_values'), sso.acr)
    assert.equal(parameters.get('redirect_uri'), sso.origin + '/api/sso/callback')
    const state = code === 'badState' ? 'unexpected' : parameters.get('state')!
    const params = new URLSearchParams({ state, code })
    await assert.rejects(idp.finish('different browser', params))
    if (code === 'ok') assert.equal((await idp.finish(handle, params)).sub, sso.owner)
    else await assert.rejects(idp.finish(handle, params))
    await assert.rejects(idp.finish(handle, params))
  }
})

test('only the configured subject can initialize SSO, removed subjects stay disabled', async (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const login = (sub: string, email: string) =>
    store.tx((tx) => tx.federate(sso, { sub, email, name: 'Member' }, true))
  await assert.rejects(login('other', 'user@example.test'))
  const owner = await login(sso.owner, claims.email)
  assert.equal(await login(sso.owner, claims.email), owner)
  await assert.rejects(
    store.tx((tx) =>
      tx.federate({ ...sso, owner: 'other' }, { ...claims, sub: 'other', email: 'other@example.test' }, true),
    ),
  )
  await assert.rejects(login('other', claims.email))
  const uid = await login('other', 'user@example.test')
  const members = await store.tx((tx) => tx.members())
  assert.equal(members.filter((m) => m.admin).length, 1)
  await store.tx((tx) => tx.removeMember(uid))
  await assert.rejects(login('other', 'user@example.test'))
})

test('SSO registration cannot turn a local installation into another owner account', async (t) => {
  const { firstWorkspace } = await import('../server/store.ts')
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  await store.tx((tx) => tx.init(firstWorkspace('Local', true)))
  await assert.rejects(store.tx((tx) => tx.federate(sso, claims, true)))
})
