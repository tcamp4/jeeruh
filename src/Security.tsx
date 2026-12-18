import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Database,
  Download,
  FileCheck2,
  LockKeyhole,
  Network,
  ShieldCheck,
  Users,
} from 'lucide-react'
import type { Role, Access } from '../shared/model.ts'
import { roles } from '../shared/model.ts'
import { Avatar, Modal, ModalTitle, request, useApp } from './ui.tsx'

export async function download(path: string, filename: string) {
  const data = await request(path)
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function SecurityLinks() {
  const { data, open, project } = useApp()
  if (!data.me.admin) return null
  return (
    <section className="security-links">
      <button onClick={() => open({ type: 'access' })}>
        <Users />
        <span>
          <b>Project access</b>
          <small>{project.name} · Roles and visibility</small>
        </span>
        <ChevronRight />
      </button>
      <button onClick={() => open({ type: 'security' })}>
        <ShieldCheck />
        <span>
          <b>Security & audit</b>
          <small>Deployment controls and event history</small>
        </span>
        <ChevronRight />
      </button>
    </section>
  )
}
function RoleSelect({ name, value, set }: { name: string; value: Role; set: (s: Role) => void }) {
  return (
    <select aria-label={name} value={value} onChange={(e) => set(e.target.value as Role)}>
      {roles.map((r) => (
        <option value={r} key={r}>
          {{ none: 'No access', viewer: 'Viewer', editor: 'Editor' }[r]}
        </option>
      ))}
    </select>
  )
}
export function AccessPanel() {
  const { data, project, open, act, busy, notify } = useApp()
  const [revision] = useState(data.revision)
  const [access, set] = useState<Access>(project.access ?? { defaultRole: 'editor', grants: {} })
  return (
    <Modal label="Project access" className="permissions">
      <ModalTitle>Project access</ModalTitle>
      <div className="stack pad">
        <button className="link settings-back" onClick={() => open({ type: 'settings' })}>
          <ArrowLeft size={14} />
          Settings
        </button>
        <div>
          <h2>{project.name}</h2>
          <p className="hint">
            Viewers can read issues. Editors can create, edit and comment. Workspace owners manage access and
            can view all issues.
          </p>
        </div>
        <div className="member">
          <b>Default for members</b>
          <RoleSelect
            name="Default access"
            value={access.defaultRole}
            set={(defaultRole) => set({ ...access, defaultRole })}
          />
        </div>
        <div className="divider" />
        {data.members.map((m) => (
          <div key={m.id} className="member">
            <Avatar person={m} size={30} />
            <span>{m.name}</span>
            {m.admin ? (
              <small>Owner</small>
            ) : (
              <select
                aria-label={'Access for ' + m.name}
                value={access.grants[m.id] ?? ''}
                onChange={(e) => {
                  const grants = { ...access.grants }
                  if (e.target.value) grants[m.id] = e.target.value as Role
                  else delete grants[m.id]
                  set({ ...access, grants })
                }}
              >
                <option value="">Inherit default</option>
                <option value="none">No access</option>
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
            )}
          </div>
        ))}
        <p className="hint">
          Use the visibility setting on an individual issue to limit its audience further. Removing access
          does not recall previous downloads.
        </p>
        {revision !== data.revision && (
          <p className="notice">The workspace changed. Reopen this panel to review the current roles.</p>
        )}
        <button
          className="button primary"
          disabled={busy || revision !== data.revision}
          onClick={async () => {
            if (await act({ type: 'access', project: project.key, access }, undefined, revision)) {
              open(null)
              notify('Project access updated')
            }
          }}
        >
          Save access
        </button>
      </div>
    </Modal>
  )
}

interface RecordSet {
  count: number
  head: string
  records: { seq: string | number; event: string }[]
}
export function SecurityPanel() {
  const {
    data: { security: s, members },
    open,
    notify,
  } = useApp()
  const [report, set] = useState<RecordSet>()
  const [error, fail] = useState(false)
  useEffect(() => {
    void request<RecordSet>('audit')
      .then(set)
      .catch(() => fail(true))
  }, [])
  return (
    <Modal label="Security and audit" className="security-panel">
      <ModalTitle>
        <ShieldCheck />
        Security & audit
      </ModalTitle>
      <div className="pad stack">
        <button className="link settings-back" onClick={() => open({ type: 'settings' })}>
          <ArrowLeft size={14} />
          Settings
        </button>
        <div className="security-grid">
          <div>
            <LockKeyhole />
            <b>Authentication</b>
            <small>
              {s.sso ? 'Single sign-on' : 'Local accounts'} · {s.mfa ? 'MFA required' : 'MFA not required'}
            </small>
          </div>
          <div>
            <Database />
            <b>{s.postgres ? 'PostgreSQL' : 'SQLite'}</b>
            <small>{s.encrypted ? 'Content encrypted' : 'Host storage protection'}</small>
          </div>
          <div>
            <Network />
            <b>Inference</b>
            <small>{s.isolated ? 'Internal endpoints only' : 'Operator configured'}</small>
          </div>
          <div>
            <ShieldCheck />
            <b>AI identifiers</b>
            <small>
              {{ redact: 'Redact matches', block: 'Block on match', off: 'Detection off' }[s.privacy]}
            </small>
          </div>
        </div>
        <p className="hint">
          {s.hardened ? 'Hardened' : 'Standard'} profile · Idle sign-out after {s.idle / 60000} minutes.
          Network isolation and backup retention are managed by your infrastructure team.
        </p>
        <div className="section-head">
          <h3>Audit history</h3>
          <button
            disabled={!report}
            className="button small"
            onClick={() =>
              void download('audit?export=1', 'jeeruh-audit.json').catch((e) => notify(e.message))
            }
          >
            <Download size={15} />
            Export signed log
          </button>
        </div>
        {error ? (
          <p className="error">Could not verify the audit log. Contact your administrator.</p>
        ) : report ? (
          <>
            <div className="audit-verified">
              <CheckCircle2 size={17} />
              Chain verified · {report.count} events
              <code title={report.head}>{report.head.slice(0, 12)}…</code>
            </div>
            <div className="audit-list">
              {report.records.map((r) => {
                const event = JSON.parse(r.event)
                return (
                  <div className="audit-row" key={r.seq}>
                    <FileCheck2 size={16} />
                    <div>
                      <b>{event.action}</b>
                      <small>
                        {members.find((m) => m.id === event.actor)?.name ??
                          (event.actor === 'anonymous' ? 'Unauthenticated' : 'Former member')}{' '}
                        · {new Date(event.at).toLocaleString()}
                      </small>
                    </div>
                    <span className={event.result >= 400 ? 'error' : ''}>#{r.seq}</span>
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <p className="hint">Verifying signed events…</p>
        )}
      </div>
    </Modal>
  )
}
