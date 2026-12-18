import * as oidc from 'openid-client'
import { z } from 'zod'
import type { SSO } from './security.ts'
import { Problem } from './actions.ts'
import { digest } from './store.ts'

export function identity(claims: unknown, sso: SSO) {
  const parsed = z
    .object({
      sub: z.string().min(1),
      email: z.email(),
      email_verified: z.literal(true),
      name: z.string().trim().min(1).optional(),
      groups: z.array(z.string()),
      acr: z.string().optional(),
    })
    .safeParse(claims)
  if (!parsed.success || !parsed.data.groups.includes(sso.group) || (sso.acr && parsed.data.acr !== sso.acr))
    throw new Problem('The identity does not meet access policy.', 403)
  const { sub, email, name } = parsed.data
  return { sub, email, name: (name || email).slice(0, 60) }
}
export async function provider(sso: SSO, transport: typeof fetch = fetch) {
  const origin = new URL(sso.issuer).origin
  const check = (url: string) => {
    if (new URL(url).origin !== origin) throw new Problem('Unexpected identity endpoint.', 403)
  }
  const config = await oidc.discovery(new URL(sso.issuer), sso.client, sso.clientSecret, undefined, {
    [oidc.customFetch]: async (url, options) => {
      check(url)
      return transport(url, { ...options, redirect: 'error' } as RequestInit)
    },
    execute: [oidc.enableNonRepudiationChecks],
  })
  const redirect_uri = sso.origin + '/api/sso/callback'
  const flows = new Map<string, { state: string; verifier: string; nonce: string; expires: number }>()
  return {
    async start() {
      const verifier = oidc.randomPKCECodeVerifier(),
        nonce = oidc.randomNonce(),
        state = oidc.randomState(),
        handle = oidc.randomState()
      const url = oidc.buildAuthorizationUrl(config, {
        scope: 'openid email profile',
        response_type: 'code',
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        redirect_uri,
        ...(sso.acr ? { acr_values: sso.acr } : {}),
      })
      check(url.href)
      for (const [id, flow] of flows) if (flow.expires < Date.now()) flows.delete(id)
      if (flows.size > 3000) throw new Problem('Too many pending sign-ins.', 429)
      flows.set(digest(handle), { verifier, nonce, state, expires: Date.now() + 300000 })
      return { url: url.href, handle }
    },
    async finish(handle: string, params: URLSearchParams) {
      const key = digest(handle),
        flow = flows.get(key)
      flows.delete(key)
      if (!flow || flow.expires < Date.now()) throw new Problem('Sign-in expired.', 401)
      const url = new URL(redirect_uri)
      url.search = params.toString()
      const result = await oidc.authorizationCodeGrant(config, url, {
        pkceCodeVerifier: flow.verifier,
        expectedNonce: flow.nonce,
        expectedState: flow.state,
        idTokenExpected: true,
      })
      return identity(result.claims(), sso)
    },
  }
}
