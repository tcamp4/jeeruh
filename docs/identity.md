# Hospital sign-in

Backlog Bear supports either local accounts or OpenID Connect (OIDC). In OIDC mode the hospital manages credentials, MFA, recovery and staff lifecycle. Backlog Bear disables local registration, password login and invitations. Configure the identity path before initializing a workspace. Changing identity systems on an existing database needs an explicit account migration. Email addresses never automatically link accounts.

## Use an internal identity provider

The [Rust server](../backend/src/sso.rs) uses the authorization code flow. Register a confidential client with a client secret, PKCE S256, **RS256** signed ID tokens and an exact HTTPS callback. The server supports client secret POST and Basic authentication. The existing `NODE_EXTRA_CA_CERTS` setting supplies a PEM trust bundle for the internal issuer. For the example hostname the callback is `https://backlogbear.hospital.test/api/sso/callback`. Disable implicit and password grants. Use the standard openid, profile and email scopes.

All discovery, signing key, authorization and token endpoints must share the issuer's HTTPS origin. The browser and Backlog Bear must resolve the issuer and trust its certificate. Isolated mode requires an explicit allowed origin. Use an internal broker where upstream endpoints differ. The ID token must include these claims.

| Claim | Requirement |
| --- | --- |
| `sub` | Stable, unique subject in this issuer. Pin the first owner by this exact claim. |
| `email` and `email_verified` | Valid, unique address and boolean true, backed by a verified identity record |
| `name` | Optional display name. The email is the fallback. |
| `groups` | Array of strings containing the precise access group, such as `/backlogbear` |
| `acr` | Exact authentication context string resulting from the MFA policy, such as `2` if that context actually requires MFA |

Backlog Bear requests the configured assurance level and checks the signed result. Never map a constant assurance claim or silently mark unverified emails verified. Test a session with password alone, including existing SSO cookies. It must require step-up or fail. Check session lifetime, reauthentication and workstation lock behavior at both layers.

## Keycloak, SAML and LDAP

A hospital can run [Keycloak](https://www.keycloak.org/docs/latest/server_admin/index.html) internally. Start with the [client template](../deploy/identity/client.json). Replace the callback before import, generate the client secret in the realm and add the `/backlogbear` group. Configure the realm's browser flow and authentication levels for the organization's MFA policy. The supplied group mapper emits full group paths. Verify the ID token, including its subject and assurance level, using approved internal tooling. Keep tokens out of support requests.

- For Active Directory or LDAP, use Keycloak user federation over authenticated LDAPS or StartTLS with a least-privileged bind account. Map stable directory IDs and authorized groups. Configure synchronization and disablement.
- For SAML, use a Keycloak identity provider connection. Validate metadata, signing certificates, expected issuer, audience and authentication context. Enforce MFA in the broker if upstream assurance cannot be established.
- For Entra ID or Okta, a provider must meet all the OIDC endpoint and claim requirements above. Broker or map claims where necessary. Cloud-dependent sign-in requires connectivity. For a disconnected hospital use an internal directory, broker and authenticator.

SAML and LDAP terminate at the broker. Backlog Bear itself speaks OIDC. The administrator supplies an existing identity service. The template creates neither a directory nor an MFA policy.

## Docker Compose configuration

Use the [hospital setup](hospital.md) through step 3. Create a dedicated internal Docker network, or use an existing isolated broker network. Join the internal TLS broker or its proxy to that network with a DNS alias matching its certificate. Do not expose other services there.

```sh
docker network create --internal backlogbear-identity
```

Place the secret in `private/keys/oidc-client` and the public issuer CA bundle in `private/keys/idp-ca.pem`. Give the container UID read access to these mounted files. Keep the enclosing host directories private. Supply equivalent values to the following through your deployment manager. Obtain the subject as issued to this particular client.

```sh
export BACKLOGBEAR_ORIGIN=https://backlogbear.hospital.test
export BACKLOGBEAR_OIDC_ISSUER=https://id.hospital.test/realms/staff
export BACKLOGBEAR_IDP_ALLOWED_ORIGIN=https://id.hospital.test
export BACKLOGBEAR_OIDC_CLIENT_ID=backlogbear
export BACKLOGBEAR_OIDC_GROUP=/backlogbear
export BACKLOGBEAR_OIDC_ACR=2
export BACKLOGBEAR_OWNER_SUB=replace-with-the-designated-subject
export BACKLOGBEAR_IDENTITY_NETWORK=backlogbear-identity
docker compose -f compose.hospital.yaml -f compose.sso.yaml up -d --wait --wait-timeout 300
```

Here the public origin assumes internal HTTPS on port 443. Configure the hospital gateway or bind port accordingly. Include any nonstandard port in the origin and registered callback. Keep both Compose files in all subsequent startup commands. The app must reach the issuer before becoming ready. Check TLS, time and DNS if discovery fails.

## Access lifecycle

1. Sign in with the designated owner first. Only this subject may initialize the workspace. Treat the owner binding, issuer and client configuration as privileged security settings.
2. Have an authorized test member sign in. A previously unknown subject is provisioned on first sign-in. In the hardened profile, members wait for the owner to grant access to projects.
3. Test invalid assurance, missing group, incorrect audience, a disabled member, logout and an interrupted login. Authorization state is one-use and expires after five minutes. A restart discards outstanding login attempts.
4. On departure, revoke access at the provider and remove the member in **Settings → Members**. Removing a member in Backlog Bear revokes local sessions and disables the issuer-subject binding. Reinstatement requires an administrator-reviewed recovery process. Provider changes alone take effect at the next authentication. Backlog Bear has no SCIM synchronization or provider-initiated logout. Local sign-out does not end an upstream browser session.
5. Rehearse loss of owner access and emergency administration with the hospital's identity and recovery teams. Preserve the owner subject when restoring the provider. There is no hidden bypass account.
