# Hospital security and privacy review

**Use synthetic data until your organization approves the specific deployment and workflow.** Backlog Bear is an open-source issue tracker. Installing the software, enabling the hardened profile or keeping AI on site cannot establish HIPAA compliance. The hospital must evaluate its own risks, policies, workforce, contracts and technical implementation. This checklist supports that review. It provides no certification or legal determination.

## Start with the workflow

Prefer operational tickets without patient information. A facilities team can schedule a device repair with an equipment asset tag and an internal location. Avoid patient names, record numbers and screenshots of medical records. When clinical detail is essential, use an approved clinical system and follow the organization's rules for references and identifiers. Even a reference may be identifying.

Document who can enter, view, export, support and recover each kind of data. Include browser caches and downloads, comments, attachments, identity assertions, prompts, model memory, generated text, backups, diagnostics, audit events and administrative access. Apply the [HHS minimum necessary guidance](https://www.hhs.gov/hipaa/for-professionals/privacy/guidance/minimum-necessary-requirement/index.html) where applicable. Project defaults and issue restrictions help limit access. Owners and operators with access to runtime keys hold elevated privileges.

## Safeguard review

The following is a partial implementation map for the [HHS Security Rule overview](https://www.hhs.gov/hipaa/for-professionals/security/laws-regulations/index.html). Verify current requirements with the privacy and security officers. Evaluate applicable implementation specifications and document any alternative measures and their rationale.

| Area | What Backlog Bear provides | Hospital decisions and evidence |
| --- | --- | --- |
| Administrative safeguards, 45 CFR section 164.308 | Deployment inventory, access policies, session controls and audit exports | Assign responsibility, conduct a risk analysis, manage identified risks, document workforce authorization and training, review access, maintain incident procedures and reassess after changes. |
| Contingency planning, section 164.308(a)(7) | Encrypted database backups, a recovery helper and a sample scheduled job | Define availability and recovery targets, emergency procedures, separate key custody and continuity during outages. Test restoration, role recovery and loss of an identity provider. |
| Physical safeguards, section 164.310 | Deployments can remain on hospital equipment | Control facilities, devices, workstations, removable media, secure destruction, screen locking and access to storage and consoles. |
| Access and authentication, section 164.312(a), (d) | Named users, local authenticator codes or signed OIDC assurance, project roles, restricted issues, idle and absolute session expiration | Require individual identities, enforce MFA at the provider, revoke access promptly, test emergency access procedures and review broad owner privileges. The sample has one owner and no emergency bypass. |
| Audit controls, section 164.312(b) | Signed event chain, snapshot and attachment access events, mutation and AI events, database restrictions and an independent verifier | Retain exports and checkpoints on separately controlled write-once media. Monitor gaps and suspicious activity. Collect privileged database, host, identity, gateway and key-management logs separately. |
| Integrity, section 164.312(c) | Authenticated encryption for selected content, transactional edits, revision checks and audit verification | Validate imported artifacts, detect rollback, secure dependencies, monitor changes, investigate verification failures and drill recovery. A privileged host compromise can defeat application controls. |
| Transmission security, section 164.312(e) | Browser HTTPS, secure cookies, internal model service, limited endpoints and network policy examples | Operate trusted TLS and certificate rotation. Protect internal links, including database, model, backups and ingress. Deny public egress, verify DNS policy and test actual network isolation. |
| Organizational and documentation requirements, sections 164.314 and 164.316 | Published architecture, source, operational guide and testable controls | Identify applicable business associates, maintain required agreements and written procedures, document implementation decisions and reviews, and apply applicable retention requirements. |

## AI and third parties

The built-in identifier filter matches patterns. It can miss names, uncommon formats, indirect identifiers and identifiers embedded in images. Blocking or replacing matches does **not** establish de-identification under either the Safe Harbor or Expert Determination method described in [HHS de-identification guidance](https://www.hhs.gov/hipaa/for-professionals/privacy/special-topics/de-identification/index.html). Treat sensitive input, context and output as sensitive throughout the system. Users must review proposed edits, particularly any change that copies text from a restricted issue into a broader project.

An open-source license addresses use and distribution of software. Whether a vendor is a business associate depends on its services and access to data. Evaluate providers for hosting, backup, remote support, identity, monitoring and inference, and execute required business associate agreements before disclosure. See [HHS guidance on software vendors](https://www.hhs.gov/hipaa/for-professionals/faq/is-software-vendor-business-associate/index.html) and [HHS cloud guidance](https://www.hhs.gov/hipaa/for-professionals/special-topics/health-information-technology/cloud-computing/index.html). No remote support or cloud inference is needed by the supplied hospital stack.

## Evidence for a go-live decision

- Record the approved use case, prohibited data, data-flow diagram, owners, assessment date, risk register and remediation decisions.
- Capture proof of negative access tests for unrelated projects, restricted issues, images, model context, exports and recently removed accounts. Test shared workstations and lost authenticators.
- Verify that no prompt bodies, login tokens, request bodies, QR codes or screenshots reach monitoring and support channels. Confirm that no cloud model is reachable. Evaluate model accuracy, hallucinations, prompt injection and accidental disclosure with representative synthetic tickets.
- Rehearse recovery from an encrypted backup, a key compromise, an outage and a suspected unauthorized export. Identify the incident response team, preserve evidence and route possible breaches for assessment under the [HHS Breach Notification Rule](https://www.hhs.gov/hipaa/for-professionals/breach-notification/index.html) and other applicable rules.
- Require security, privacy, operational and clinical governance review appropriate to the intended use. Retest after changes to models, networks, identity mappings, code or hosting. The single-replica sample, limited local recovery, manual audit archiving and absence of automatic directory deprovisioning all need an operational decision.
