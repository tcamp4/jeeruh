import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import QRCode from 'qrcode'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { Board } from './Board.tsx'
import { Workspace } from './Shell.tsx'
import { Brand, Context, liveDemo, request, RequestError } from './ui.tsx'
import { DemoBar } from './DemoBar.tsx'
import type { Action, Snapshot } from '../shared/model.ts'
import type { Overlay, Page } from './ui.tsx'
import { Views } from './Views.tsx'
import { Overlays } from './Overlays.tsx'
import './styles.css'
import './panels.css'
import './planning.css'

type Screen = { screen: 'login' | 'setup' | 'bootstrap' | 'sso' }
const invite =
  new URLSearchParams(location.hash.slice(1)).get('invite') ??
  new URLSearchParams(location.search).get('invite')

function Welcome({ screen }: Screen) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const register = screen === 'setup' || screen === 'bootstrap' || !!invite
  const [factor, setFactor] = useState<{ challenge: string; enroll?: string }>()
  const [image, setImage] = useState('')
  if (screen === 'sso')
    return (
      <main className="welcome">
        <section className="auth stack">
          <Brand />
          <h1>Sign in to Backlog Bear</h1>
          {location.search.includes('sso=denied') && (
            <p className="error">
              Your sign-in did not meet the workspace access policy. Contact your identity administrator.
            </p>
          )}
          <a className="button primary" href="/api/sso">
            Continue with single sign-on
          </a>
        </section>
      </main>
    )
  if (factor)
    return (
      <main className="welcome">
        <form
          className="auth stack"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            try {
              await request('mfa', {
                challenge: factor.challenge,
                code: new FormData(e.currentTarget).get('code'),
              })
              location.replace('/')
            } catch (err) {
              setError((err as Error).message)
              setBusy(false)
            }
          }}
        >
          <Brand />
          <h1>{factor.enroll ? 'Set up two-factor sign-in' : 'Verify your sign-in'}</h1>
          {factor.enroll && (
            <>
              <p className="hint">Scan with your authenticator, or enter the setup key manually.</p>
              <img className="enroll-code" src={image} alt="Authenticator setup QR code" />
              <details>
                <summary>Show setup key</summary>
                <code>{new URL(factor.enroll).searchParams.get('secret')}</code>
              </details>
            </>
          )}
          <label>
            Authenticator code
            <input
              name="code"
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              autoComplete="one-time-code"
              maxLength={6}
              autoFocus
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary" disabled={busy}>
            Verify and sign in
          </button>
          <a href="/" className="link">
            Return to sign in
          </a>
        </form>
      </main>
    )
  return (
    <main className="welcome">
      <form
        className="auth stack"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          const fields = Object.fromEntries(new FormData(e.currentTarget))
          try {
            const result = await request<{ challenge: string; enroll?: string }>(
              register ? 'register' : 'login',
              { ...fields, invite: invite ?? undefined },
            )
            if (result.challenge) {
              if (result.enroll) setImage(await QRCode.toDataURL(result.enroll, { width: 192, margin: 2 }))
              setError('')
              setFactor(result)
              setBusy(false)
              return
            }
            location.replace('/')
          } catch (e) {
            setError((e as Error).message)
            setBusy(false)
          }
        }}
      >
        <Brand />
        <h1>{invite ? 'Join your team' : register ? 'Set up your workspace' : 'Welcome back'}</h1>
        {screen === 'bootstrap' && (
          <label>
            Bootstrap token
            <input type="password" required name="setupToken" autoComplete="off" />
          </label>
        )}
        {register && !invite && (
          <label>
            Workspace name
            <input required maxLength={60} name="workspace" placeholder="Acme Studio" />
          </label>
        )}
        {register && (
          <label>
            Your name
            <input required maxLength={60} name="name" autoComplete="name" />
          </label>
        )}
        <label>
          Email
          <input required type="email" name="email" autoComplete="email" />
        </label>
        <label>
          Password
          <input
            required
            minLength={10}
            maxLength={256}
            name="password"
            autoComplete={register ? 'new-password' : 'current-password'}
            type="password"
            placeholder={register ? 'At least 10 characters' : ''}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="button primary" disabled={busy}>
          {register ? (invite ? 'Join workspace' : 'Create workspace') : 'Sign in'}
          <ArrowRight size={16} />
        </button>
        {invite && (
          <a className="link" href="/">
            Back to workspace
          </a>
        )}
      </form>
    </main>
  )
}

const paths: Record<Page, string> = {
  Board: 'board',
  Backlog: 'backlog',
  Issues: 'issues',
  Releases: 'releases',
  'Project settings': 'setup',
  Reports: 'reports',
  Timeline: 'timeline',
  Insights: 'insights',
  'My issues': 'mine',
  Inbox: 'inbox',
}
function getRoute() {
  const [key, path, issue] = location.hash.slice(1).split('/')
  const page = (Object.keys(paths).find((k) => paths[k as Page] === path) as Page) || 'Board'
  return { key, page, issue, mode: path === 'kanban' ? true : path === 'sprint' ? false : undefined }
}

function App() {
  const [data, setData] = useState<Snapshot>()
  const [screen, setScreen] = useState<Screen['screen']>()
  const [failure, setFailure] = useState('')
  const [route, setRoute] = useState(getRoute)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const timer = useRef<number>(undefined)
  const revision = useRef(0)
  const lastInput = useRef(Date.now())
  const user = useRef('')
  const visibleIssues = useRef<string[]>([])
  const visibleProjects = useRef<string[]>([])
  const active = useRef(false)
  const pending = useRef(false)
  const notify = useCallback((message: string) => {
    setToast(message)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 3500)
  }, [])
  function update(next: Snapshot) {
    if (next.revision < revision.current) return
    if (user.current && user.current !== next.me.id) {
      location.replace('/')
      return
    }
    const ids = new Set(next.issues.map((i) => i.id))
    const keys = new Set(next.projects.map((p) => p.key))
    if (
      visibleIssues.current.some((id) => !ids.has(id)) ||
      visibleProjects.current.some((k) => !keys.has(k))
    ) {
      // Discard cached drafts and chat history when access shrinks.
      setOverlay(null)
    }
    visibleIssues.current = [...ids]
    visibleProjects.current = [...keys]
    user.current = next.me.id
    revision.current = next.revision
    setData(next)
    setScreen(undefined)
  }
  const refresh = useCallback(async (force = false) => {
    try {
      const next = await request<Snapshot | Screen | null>(
        'state' + (force ? '' : '?revision=' + revision.current + '&user=' + user.current),
        undefined,
        active.current,
      )
      active.current = false
      setFailure('')
      if (next && 'screen' in next) {
        setScreen(next.screen)
        setData(undefined)
        setOverlay(null)
        user.current = ''
        revision.current = 0
      } else if (next) update(next)
    } catch {
      setFailure('Unable to reach the server.')
    }
  }, [])
  useEffect(() => {
    void refresh(true)
    const timer = liveDemo
      ? undefined
      : window.setInterval(() => {
          if (!document.hidden && !pending.current) void refresh()
        }, 12000)
    const hashChange = () => {
      setRoute(getRoute())
      setOverlay(null)
    }
    window.addEventListener('hashchange', hashChange)
    return () => {
      clearInterval(timer)
      window.removeEventListener('hashchange', hashChange)
    }
  }, [refresh])

  useEffect(() => {
    if (!data || data.demo) return
    const lock = () => {
      if (Date.now() - lastInput.current < data.security.idle) return
      setData(undefined)
      void request('logout', {}).finally(() => location.replace('/'))
    }
    const input = () => {
      lock()
      lastInput.current = Date.now()
      active.current = true
    }
    const timer = window.setInterval(lock, 1000)
    window.addEventListener('pointerdown', input, true)
    window.addEventListener('keydown', input, true)
    window.addEventListener('focus', lock)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pointerdown', input, true)
      window.removeEventListener('keydown', input, true)
      window.removeEventListener('focus', lock)
    }
  }, [data])
  const project = data?.projects.find((p) => p.key === route.key) ?? data?.projects[0]
  const page = route.page
  const defaultKanban = project?.config?.board === 'Kanban'
  const kanban = page === 'Board' && (route.mode ?? defaultKanban)
  function switchBoard(value: boolean) {
    if (project) changeRoute(project.key, 'Board', undefined, value === defaultKanban ? undefined : value)
  }
  const shown =
    overlay ??
    (route.issue && data?.issues.some((i) => i.id === route.issue)
      ? { type: 'issue' as const, id: route.issue }
      : null)
  function changeRoute(key: string, page: Page, issue?: string, mode?: boolean) {
    const target = page === 'Board' && mode !== undefined ? (mode ? 'kanban' : 'sprint') : paths[page]
    const hash = '#' + key + '/' + target + (issue ? '/' + issue : '')
    history.replaceState(null, '', hash)
    setRoute(getRoute())
  }
  function open(panel: Overlay) {
    if (panel?.type === 'create' && project?.role === 'viewer') {
      notify('This project is read-only')
      return
    }
    if (
      !data?.me.admin &&
      panel &&
      ['project', 'editProject', 'sprint', 'finish', 'plan', 'security', 'access'].includes(panel.type)
    ) {
      notify('Workspace owner access required')
      return
    }
    if (project && (route.issue || panel?.type === 'issue')) {
      changeRoute(project.key, page, panel?.type === 'issue' ? panel.id : undefined, route.mode)
    }
    setOverlay(panel)
    setToast('')
  }
  function navigate(key: string, page: Page) {
    setOverlay(null)
    changeRoute(key, page)
    document.querySelector('.page')?.scrollTo(0, 0)
  }
  useEffect(() => {
    document.title =
      (project ? page + ' · ' + project.name + ' · ' : '') + 'Backlog Bear' + (liveDemo ? ' demo' : '')
    function keydown(event: KeyboardEvent) {
      if (!data || shown || event.defaultPrevented) return
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && (key === 'k' || (!liveDemo && key === 'j'))) {
        event.preventDefault()
        open({ type: key === 'k' ? 'search' : 'agent' })
      } else if (
        key === 'c' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(event.target as Element).closest('input,textarea,select')
      ) {
        event.preventDefault()
        open({ type: 'create', backlog: page === 'Backlog' || page === 'Issues' || kanban })
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })

  async function act(action: Action, message?: string, version?: number) {
    const base = version ?? revision.current
    const deltaFor = action.type === 'update' && data?.revision === base ? data.me.id : undefined
    return mutate('action', { revision: base, action, deltaFor }, message)
  }
  async function mutate(path: string, body: unknown, message?: string, image?: File, files: File[] = []) {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    try {
      type Edit = Pick<Snapshot, 'me' | 'activity' | 'revision'> & { delta: Snapshot['issues'][number] }
      const response = await request<Snapshot | Edit>(path, body)
      let next: Snapshot
      if ('delta' in response) {
        const { delta, me, activity, revision: saved } = response
        if (
          !data ||
          user.current !== me.id ||
          data.me.id !== me.id ||
          data.revision + 1 !== saved ||
          !data.issues.some((i) => i.id === delta.id)
        ) {
          await refresh(true)
          return true
        }
        next = {
          ...data,
          me,
          activity,
          revision: saved,
          issues: data.issues.map((i) => (i.id === delta.id ? delta : i)),
        }
      } else next = response
      update(next)
      if (image) {
        const id = next.issues[0].id
        try {
          const withImage = await request<Snapshot>(
            'images?issue=' + id + '&revision=' + next.revision,
            image,
          )
          update(withImage)
          next = withImage
        } catch {
          setOverlay({ type: 'issue', id })
          notify('Created ' + id + '. The image was not attached. Try uploading it here.')
          return false
        }
      }
      if (files.length) {
        const id = next.issues[0].id
        let uploaded = 0
        for (const file of files) {
          const form = new FormData()
          form.set('file', file)
          try {
            next = await request<Snapshot>('files?issue=' + id + '&revision=' + next.revision, form)
            update(next)
            uploaded++
          } catch (err) {
            if (err instanceof RequestError && [401, 409].includes(err.status)) await refresh(true)
            setOverlay({ type: 'issue', id })
            notify(
              'Created ' +
                id +
                ' with ' +
                uploaded +
                ' of ' +
                files.length +
                ' files. ' +
                (err as Error).message,
            )
            return false
          }
        }
      }
      if (message) notify(message)
      return true
    } catch (error) {
      if (error instanceof RequestError && [401, 409].includes(error.status)) await refresh(true)
      notify((error as Error).message)
      return false
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (screen) return <Welcome screen={screen} />
  if (data && !project)
    return (
      <main className="welcome">
        <section className="auth stack">
          <Brand />
          <h1>Waiting for project access</h1>
          <p>
            Signed in as {data.me.name}. Ask the workspace owner to give you access. Your board will appear
            here automatically.
          </p>
          <button
            className="button"
            onClick={async () => {
              await request('logout', {})
              location.replace('/')
            }}
          >
            Sign out
          </button>
        </section>
      </main>
    )
  if (!data || !project)
    return (
      <div className="loader">
        <Brand />
        {failure && (
          <button className="button" onClick={() => void refresh(true)}>
            <RefreshCw size={16} />
            Retry connection
          </button>
        )}
      </div>
    )
  return (
    <Context.Provider
      value={{ data, project, page, kanban, switchBoard, open, navigate, act, mutate, notify, busy, toast }}
    >
      {liveDemo && <DemoBar />}
      <Workspace>
        {failure && <div className="offline">{failure} Reconnecting…</div>}
        {page === 'Board' ? (
          <Board key={project.key + page} />
        ) : (
          <Views key={page + project.key} refresh={() => refresh(true)} />
        )}
      </Workspace>
      {shown && <Overlays key={shown.type === 'issue' ? shown.id : shown.type} panel={shown} />}
      {!shown && toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </Context.Provider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
