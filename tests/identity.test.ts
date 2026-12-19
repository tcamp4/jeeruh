import { test } from 'node:test'
import { once } from 'node:events'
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

const binary = process.env.BACKLOGBEAR_TEST_BINARY
if (binary) {
  test('native OIDC through discovery, TLS, PKCE, signed claims, browser binding and replay checks', async (t) => {
    const { createServer } = await import('node:https')
    const { execFileSync } = await import('node:child_process')
    const { mkdtemp, readFile, writeFile, rm } = await import('node:fs/promises')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { startNative } = await import('./native.ts')
    const dir = await mkdtemp(join(tmpdir(), 'bb-oidc-'))
    const pem = join(dir, 'cert.pem')
    const key = join(dir, 'key.pem')
    const config = join(dir, 'local.cnf')
    let app: Awaited<ReturnType<typeof startNative>> | undefined
    t.after(async () => {
      await app?.stop()
      await rm(dir, { recursive: true, force: true })
    })
    const ca = join(dir, 'test-ca.pem')
    await writeFile(
      config,
      '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=127.0.0.1\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n[server]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n',
    )
    const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'pipe', cwd: dir })
    openssl(
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-x509',
      '-days',
      '1',
      '-sha256',
      '-config',
      config,
      '-extensions',
      'ca',
      '-subj',
      '/CN=Test authority',
      '-keyout',
      'ca.key',
      '-out',
      ca,
    )
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-config', config, '-keyout', key, '-out', 'server.csr')
    openssl(
      'x509',
      '-req',
      '-in',
      'server.csr',
      '-CA',
      ca,
      '-CAkey',
      'ca.key',
      '-set_serial',
      '1',
      '-sha256',
      '-days',
      '1',
      '-extfile',
      config,
      '-extensions',
      'server',
      '-out',
      pem,
    )
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'staff', alg: 'RS256', use: 'sig' }
    const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url')
    let query = new URLSearchParams()
    let issuer = ''
    const idp = createServer({ key: await readFile(key), cert: await readFile(pem) }, async (req, res) => {
      const json = (obj: object) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(obj))
      }
      if (req.url === '/.well-known/openid-configuration')
        return json({
          issuer,
          authorization_endpoint: issuer + '/auth',
          token_endpoint: issuer + '/token',
          jwks_uri: issuer + '/keys',
          token_endpoint_auth_methods_supported: ['client_secret_post'],
        })
      if (req.url === '/keys') return json({ keys: [jwk] })
      if (req.url !== '/token') {
        res.writeHead(404)
        res.end()
        return
      }
      let body = ''
      for await (const chunk of req) body += chunk
      const params = new URLSearchParams(body)
      const challenge = createHash('sha256').update(params.get('code_verifier')!).digest('base64url')
      assert.equal(challenge, query.get('code_challenge'))
      assert.equal(params.get('client_secret'), sso.clientSecret)
      assert.equal(params.get('redirect_uri'), sso.origin + '/api/sso/callback')
      const code = params.get('code')
      const now = Math.floor(Date.now() / 1000)
      const payload = {
        ...claims,
        iss: issuer,
        aud: code === 'wrongAudience' ? 'other' : sso.client,
        iat: now,
        exp: now + 120,
        nonce: code === 'badNonce' ? 'wrong' : query.get('nonce'),
        groups: code === 'missingGroup' ? [] : claims.groups,
        acr: code === 'wrongAssurance' ? '1' : '2',
        sub: code === 'other' ? 'other' : claims.sub,
      }
      const input = encode({ alg: 'RS256', kid: 'staff' }) + '.' + encode(payload)
      const signature = sign('sha256', Buffer.from(input), privateKey).toString('base64url')
      return json({
        id_token: input + '.' + (code === 'badSignature' ? 'invalid' : signature),
        access_token: 'example',
        token_type: 'Bearer',
      })
    })
    idp.listen(0, '127.0.0.1')
    await once(idp, 'listening')
    t.after(() => {
      idp.close()
      idp.closeAllConnections()
    })
    const address = idp.address()
    assert.ok(address && typeof address === 'object')
    issuer = 'https://127.0.0.1:' + address.port
    app = await startNative(binary, dir, join(dir, 'sso.sqlite'), false, null, {
      NODE_EXTRA_CA_CERTS: ca,
      BACKLOGBEAR_AIR_GAP: 'true',
      BACKLOGBEAR_AUTH: 'oidc',
      BACKLOGBEAR_REQUIRE_MFA: 'true',
      BACKLOGBEAR_IDP_ALLOWED_ORIGIN: issuer,
      BACKLOGBEAR_OIDC_ISSUER: issuer,
      BACKLOGBEAR_OIDC_CLIENT_ID: sso.client,
      BACKLOGBEAR_OIDC_CLIENT_SECRET: sso.clientSecret,
      BACKLOGBEAR_OIDC_GROUP: sso.group,
      BACKLOGBEAR_OIDC_ACR: sso.acr,
      BACKLOGBEAR_OWNER_SUB: sso.owner,
      BACKLOGBEAR_ORIGIN: sso.origin,
    })
    const base = app.url + '/api'
    for (const code of [
      'other',
      'badState',
      'badNonce',
      'badSignature',
      'wrongAudience',
      'missingGroup',
      'wrongAssurance',
      'ok',
    ]) {
      const login = await fetch(base + '/sso', { redirect: 'manual' })
      assert.equal(login.status, 302)
      const Cookie = login.headers.get('set-cookie')!.split(';')[0]
      query = new URL(login.headers.get('location')!).searchParams
      assert.equal(query.get('code_challenge_method'), 'S256')
      assert.equal(query.get('acr_values'), sso.acr)
      const params = new URLSearchParams({ code, state: code === 'badState' ? 'wrong' : query.get('state')! })
      const finish = () =>
        fetch(base + '/sso/callback?' + params, { redirect: 'manual', headers: { Cookie } })
      const response = await finish()
      assert.equal(response.headers.get('location'), code === 'ok' ? '/' : '/?sso=denied', code)
      if (code === 'ok') {
        const session = response.headers
          .getSetCookie()
          .find((c) => c.startsWith('backlogbear='))!
          .split(';')[0]
        const state = await (await fetch(base + '/state', { headers: { Cookie: session } })).json()
        assert.equal(state.me.email, claims.email)
        assert.equal(state.me.admin, true)
        assert.equal(state.security.integrations, false)
        assert.equal((await finish()).headers.get('location'), '/?sso=denied')
      }
    }
  })
}
