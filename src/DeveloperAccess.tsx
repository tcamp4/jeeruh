import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  CodeXml,
  Copy,
  Eye,
  KeyRound,
  PenLine,
  Plus,
  Terminal,
} from 'lucide-react'
import type { IntegrationToken } from '../shared/model.ts'
import { Modal, ModalTitle, request, useApp } from './ui.tsx'
import './connections.css'

export function DeveloperLink() {
  const { open } = useApp()
  return (
    <button onClick={() => open({ type: 'developer' })}>
      <CodeXml />
      <span>
        <b>Developer access</b>
        <small>Project tokens, API and MCP setup</small>
      </span>
      <ChevronRight />
    </button>
  )
}

function Setup() {
  const { notify } = useApp()
  const config = JSON.stringify(
    {
      mcpServers: {
        backlogbear: {
          command: 'node',
          args: ['--experimental-strip-types', '/absolute/path/to/backlogbear/server/mcp.ts'],
          env: {
            BACKLOGBEAR_URL: location.origin,
            BACKLOGBEAR_TOKEN_FILE: '/absolute/path/to/backlogbear.token',
          },
        },
      },
    },
    null,
    2,
  )
  return (
    <div className="stack dev-setup">
      <h3>Connect an MCP client</h3>
      <p className="hint">
        Run <code>npm ci</code> in your Backlog Bear checkout with Node.js 24. Save a project token in a
        private file outside the checkout. Replace both paths below in your client configuration.
      </p>
      <div className="client-config">
        <div>
          <Terminal size={16} /> mcp.json
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(config)
                notify('Configuration copied')
              } catch {
                notify('Select the configuration to copy it')
              }
            }}
          >
            <Copy size={14} />
            Copy
          </button>
        </div>
        <pre>{config}</pre>
      </div>
      <p className="hint">
        Restart your client and ask for a sprint summary. Read-only tools are on by default. Writes also need
        a write token and <code>BACKLOGBEAR_MCP_WRITE=true</code> in the client environment.
      </p>
      <p className="hint">
        The connected client can send results to its own model. Use a client approved for your data.
      </p>
      <a
        className="link"
        href="https://github.com/tcamp4/backlogbear/blob/main/docs/developers.md"
        rel="noreferrer"
        target="_blank"
      >
        MCP and HTTP API reference <ArrowUpRight size={15} />
      </a>
    </div>
  )
}

export function DeveloperAccess() {
  const { data, open, notify } = useApp()
  const [setup, setSetup] = useState(false)
  const [tokens, setTokens] = useState<IntegrationToken[]>()
  const [result, setResult] = useState<{ token: string; record: IntegrationToken }>()
  const [name, setName] = useState('')
  const [key, setKey] = useState(data.projects.length === 1 ? data.projects[0].key : '')
  const [scope, setScope] = useState<'read' | 'write'>('read')
  const [days, setDays] = useState(7)
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const editor = data.projects.find((p) => p.key === key)?.role === 'editor'
  useEffect(() => {
    let active = true
    request<IntegrationToken[]>('tokens')
      .then((t) => {
        if (active) setTokens(t)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [])
  async function submit(id?: string) {
    if (pending || !tokens) return
    setPending(true)
    setError('')
    try {
      if (id) {
        await request('tokens/revoke', { id })
        setTokens(tokens.filter((t) => t.id !== id))
        if (result?.record.id === id) setResult(undefined)
        setConfirm('')
        notify('Token revoked')
      } else {
        const created = await request<{ token: string; record: IntegrationToken }>('tokens', {
          project: key,
          scope,
          days,
          name,
        })
        setResult(created)
        setTokens([created.record, ...tokens])
        setName('')
        setScope('read')
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  return (
    <Modal label="Developer access" className="developer">
      <ModalTitle>Developer access</ModalTitle>
      <div className="pad stack">
        <button className="link settings-back" onClick={() => open({ type: 'settings' })}>
          <ArrowLeft size={14} />
          Workspace settings
        </button>
        <div className="dev-tabs">
          <button aria-pressed={!setup} onClick={() => setSetup(false)}>
            <KeyRound size={16} />
            Project tokens
          </button>
          <button aria-pressed={setup} onClick={() => setSetup(true)}>
            <Terminal size={16} />
            MCP setup
          </button>
        </div>
        {setup ? (
          <Setup />
        ) : (
          <>
            {result ? (
              <div className="stack token-result">
                <h3>
                  <Check size={18} /> Token created
                </h3>
                <p className="hint">
                  Save this token now. It won’t be shown again. Keep it out of prompts, logs and source
                  control.
                </p>
                <input
                  aria-label="New token"
                  value={result.token}
                  readOnly
                  onFocus={(e) => e.target.select()}
                />
                <div className="inline-actions">
                  <button
                    className="button primary"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(result.token)
                        notify('Token copied')
                      } catch {
                        notify('Select the token and copy it manually')
                      }
                    }}
                  >
                    <Copy size={16} />
                    Copy token
                  </button>
                  <button className="button" onClick={() => setResult(undefined)}>
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form
                className="stack token-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  void submit()
                }}
              >
                <div>
                  <h3>New project token</h3>
                  <p className="hint">
                    Grant an MCP client or script access to one project. Your permissions still apply.
                  </p>
                </div>
                <label>
                  Token name
                  <input
                    required
                    placeholder="e.g. Engineering assistant"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={50}
                  />
                </label>
                <div className="token-fields">
                  <label>
                    Project
                    <select
                      aria-label="Project"
                      required
                      value={key}
                      onChange={(e) => {
                        setKey(e.target.value)
                        setScope('read')
                      }}
                    >
                      <option value="" disabled>
                        Choose a project
                      </option>
                      {data.projects.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Expires in
                    <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                      {[1, 7, 30].map((n) => (
                        <option key={n} value={n}>
                          {n} {n === 1 ? 'day' : 'days'}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="token-scope">
                  <button type="button" aria-pressed={scope === 'read'} onClick={() => setScope('read')}>
                    <Eye size={17} />
                    <span>
                      <b>Read only</b>
                      <small>Search and inspect issues</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!editor}
                    aria-pressed={scope === 'write'}
                    onClick={() => setScope('write')}
                  >
                    <PenLine size={16} />
                    <span>
                      <b>Read and write</b>
                      <small>{!key || editor ? 'Create, edit and comment' : 'Editor access required'}</small>
                    </span>
                  </button>
                </div>
                {scope === 'write' && (
                  <p className="notice">
                    This token can change issues as you without an approval dialog in Backlog Bear.
                  </p>
                )}
                {!window.isSecureContext && <p className="error">Use HTTPS or loopback to create a token.</p>}
                <button
                  className="button primary"
                  disabled={
                    !window.isSecureContext ||
                    !key ||
                    !name.trim() ||
                    !tokens ||
                    pending ||
                    (!editor && scope === 'write')
                  }
                >
                  <Plus size={16} />
                  Create token
                </button>
              </form>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="token-list">
              <h3>
                Your active tokens <span>{tokens?.length ?? 0}</span>
              </h3>
              {tokens?.length === 0 && <p className="hint">No active tokens.</p>}
              {tokens?.map((t) => (
                <div key={t.id} className="token-entry">
                  <KeyRound size={17} />
                  <div>
                    <b>{t.name}</b>
                    <small>
                      {t.project} · {t.scope === 'write' ? 'Read and write' : 'Read only'} · Expires{' '}
                      {new Date(t.expires).toLocaleDateString()}
                    </small>
                  </div>
                  {confirm === t.id ? (
                    <>
                      <button disabled={pending} className="link" onClick={() => setConfirm('')}>
                        Cancel
                      </button>
                      <button disabled={pending} className="link error" onClick={() => void submit(t.id)}>
                        Confirm revoke
                      </button>
                    </>
                  ) : (
                    <button disabled={pending} className="link" onClick={() => setConfirm(t.id)}>
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
