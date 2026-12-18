import { receives } from '../shared/model.ts'
import { useState } from 'react'
import {
  ChartGantt,
  ListFilter,
  Rocket,
  ChartPie,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Columns3,
  Ellipsis,
  Inbox,
  Layers,
  ListTodo,
  LogOut,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  Settings,
  Star,
  UserRoundPlus,
  Users,
  X,
} from 'lucide-react'
import { active, daysBetween, isoDay, shortDate } from '../shared/model.ts'
import { Avatar, Brand, ProjectMark, Spark, request, useApp, useDismiss, useStored } from './ui.tsx'
import type { Page } from './ui.tsx'

const sections = [
  ['Board', Columns3],
  ['Backlog', Layers],
  ['Timeline', ChartGantt],
  ['Insights', ChartNoAxesColumn],
  ['Releases', Rocket],
  ['Reports', ChartPie],
] as const

export function Sidebar({
  toggle,
  mobile,
  favorites,
}: {
  toggle: () => void
  mobile: boolean
  favorites: string[]
}) {
  const { data, navigate, open, page, project } = useApp()
  const [folded, setFolded] = useState<string | null>(null)
  const [profile, setProfile] = useState(false)
  const profileRef = useDismiss(() => setProfile(false))
  const unread = data.activity.filter((a) => receives(a, data.me.id) && a.time > data.me.readAt).length
  const go = (destination: Page) => navigate(project.key, destination)
  const projects = [...data.projects].sort(
    (a, b) => Number(favorites.includes(b.key)) - Number(favorites.includes(a.key)),
  )
  return (
    <aside className={'sidebar' + (mobile ? ' show' : '')}>
      <div className="brand-row">
        <Brand />
        <button className="icon" title="Collapse sidebar" aria-label="Collapse sidebar" onClick={toggle}>
          {mobile ? <X /> : <PanelLeft />}
        </button>
      </div>
      <nav>
        <button className="nav-item" onClick={() => open({ type: 'search' })}>
          <Search />
          Search<kbd>⌘ K</kbd>
        </button>
        <button className={'nav-item' + (page === 'Inbox' ? ' selected' : '')} onClick={() => go('Inbox')}>
          <Inbox />
          Inbox{unread > 0 && <span className="badge">{unread}</span>}
        </button>
        <button
          className={'nav-item' + (page === 'My issues' ? ' selected' : '')}
          onClick={() => go('My issues')}
        >
          <ListTodo />
          My issues
        </button>
        <button className={'nav-item' + (page === 'Issues' ? ' selected' : '')} onClick={() => go('Issues')}>
          <ListFilter />
          Issues
        </button>
        <button className="nav-item ai-nav" onClick={() => open({ type: 'agent' })}>
          <Spark size={19} />
          Jeeruh AI
        </button>
        <div className="divider" />
        <div className="section-title">
          Projects
          <button
            className="icon"
            disabled={!data.me.admin}
            title="New project"
            aria-label="New project"
            onClick={() => open({ type: 'project' })}
          >
            <Plus />
          </button>
        </div>
        <div className="projects">
          {projects.map((p) => {
            const expanded = project.key === p.key && folded !== p.key
            return (
              <div key={p.key}>
                <button
                  className={'nav-item project-name' + (expanded ? ' expanded' : '')}
                  aria-expanded={expanded}
                  onClick={() => {
                    setFolded(expanded ? p.key : null)
                    if (p.key !== project.key) navigate(p.key, 'Board')
                  }}
                >
                  <ProjectMark icon={p.icon} size={21} />
                  <span>{p.name}</span>
                  {favorites.includes(p.key) && <Star className="favorite" fill="currentColor" size={12} />}
                  {expanded ? <ChevronDown /> : <ChevronRight />}
                </button>
                {expanded && (
                  <div className="subnav">
                    {sections.map(([label, Icon]) => (
                      <button
                        key={label}
                        className={'nav-item' + (page === label ? ' selected' : '')}
                        onClick={() => go(label)}
                      >
                        <Icon />
                        {label}
                      </button>
                    ))}
                    {data.me.admin && (
                      <button
                        className={'nav-item' + (page === 'Project setup' ? ' selected' : '')}
                        onClick={() => go('Project setup')}
                      >
                        <Settings2 />
                        Project setup
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </nav>
      <div className="side-footer">
        <button className="nav-item" onClick={() => open({ type: 'team' })}>
          <UserRoundPlus />
          {data.me.admin && !data.security.sso ? 'Invite members' : 'Members'}
        </button>
        <button className="nav-item" onClick={() => open({ type: 'settings' })}>
          <Settings />
          Settings
        </button>
        <div className="profile" ref={profileRef}>
          <button className="nav-item" onClick={() => setProfile(!profile)} aria-expanded={profile}>
            <Avatar person={data.me} size={34} />
            <span className="profile-copy">
              <b>{data.me.name}</b>
              <small>{data.me.email}</small>
            </span>
            <ChevronsUpDown />
          </button>
          {profile && (
            <div className="menu above">
              <p className="menu-label">{data.name}</p>
              <button
                onClick={() => {
                  setProfile(false)
                  open({ type: 'team' })
                }}
              >
                <Users />
                Members
              </button>
              <button
                onClick={() => {
                  setProfile(false)
                  open({ type: 'settings' })
                }}
              >
                <Settings />
                Workspace settings
              </button>
              {(!data.demo || !data.me.admin) && (
                <button
                  onClick={async () => {
                    await request('logout', {})
                    location.replace('/')
                  }}
                >
                  <LogOut />
                  Sign out
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  )
}

export function Header({
  toggle,
  favorites,
  setFavorites,
}: {
  toggle: () => void
  favorites: string[]
  setFavorites: (keys: string[]) => void
}) {
  const { data, project, page, kanban, open, navigate, notify } = useApp()
  const [menu, setMenu] = useState(false)
  const ref = useDismiss(() => setMenu(false))
  const global = page === 'My issues' || page === 'Inbox'
  const favorite = favorites.includes(project.key)
  return (
    <header className="topbar">
      <button className="icon expand" aria-label="Show sidebar" onClick={toggle}>
        <PanelLeft />
      </button>
      <div className="breadcrumbs">
        {global ? (
          <span className="crumb-start">{data.name}</span>
        ) : (
          <>
            <span className="crumb-start">Projects</span>
            <span className="slash first">/</span>
            <div className="anchor" ref={ref}>
              <button className="crumb-button" onClick={() => setMenu(!menu)} aria-expanded={menu}>
                <ProjectMark icon={project.icon} size={20} />
                <span>{project.name}</span>
              </button>
              {menu && (
                <div className="menu left">
                  {data.projects.map((p) => (
                    <button
                      key={p.key}
                      onClick={() => {
                        navigate(p.key, 'Board')
                        setMenu(false)
                      }}
                    >
                      <ProjectMark icon={p.icon} />
                      {p.name}
                    </button>
                  ))}
                  {data.me.admin && (
                    <>
                      <div className="divider" />
                      <button
                        onClick={() => {
                          setMenu(false)
                          open({ type: 'editProject' })
                        }}
                      >
                        <Settings2 />
                        Project settings
                      </button>
                      <button
                        onClick={() => {
                          setMenu(false)
                          open({ type: 'project' })
                        }}
                      >
                        <Plus />
                        New project
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </>
        )}
        <span className="slash">/</span>
        <h1>{page}</h1>
        {!global && (
          <button
            className={'icon star' + (favorite ? ' favorite' : '')}
            aria-label="Pin project"
            aria-pressed={favorite}
            title={favorite ? 'Unpin project' : 'Pin project'}
            onClick={() => {
              setFavorites(
                favorite ? favorites.filter((f) => f !== project.key) : [...favorites, project.key],
              )
              notify(favorite ? 'Project unpinned' : 'Pinned to the top of Projects')
            }}
          >
            <Star fill={favorite ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>
      <div className="top-actions">
        <button
          className="button ask"
          onClick={() => open({ type: 'agent' })}
          aria-label="Ask Jeeruh"
          title="Ask Jeeruh (⌘J)"
        >
          <Spark />
          <span>Ask Jeeruh</span>
        </button>
        <button
          className="button primary"
          onClick={() => open({ type: 'create', backlog: page === 'Backlog' || page === 'Issues' || kanban })}
          disabled={project.role === 'viewer'}
          aria-label="Create issue"
          title="Create issue (C)"
        >
          <Plus size={18} />
          <span>Create issue</span>
        </button>
      </div>
    </header>
  )
}

export function BoardMode() {
  const { kanban, switchBoard } = useApp()
  return (
    <div className="board-mode" title="Choose which issues appear here">
      <select
        aria-label="Board mode"
        value={kanban ? 'Kanban' : 'Sprint'}
        onChange={(e) => switchBoard(e.target.value === 'Kanban')}
      >
        <option value="Sprint">Sprint</option>
        <option value="Kanban">Kanban</option>
      </select>
      <ChevronDown size={14} />
    </div>
  )
}
export function Banner() {
  const { data, project, open, page } = useApp()
  const [menu, setMenu] = useState(false)
  const ref = useDismiss(() => setMenu(false))
  const sprint = active(project)
  const remaining = daysBetween(isoDay(), sprint.end)
  const issues = data.issues.filter((i) => i.sprint === sprint.id)
  const done = issues.filter((i) => i.status === 'Done').length
  const percent = issues.length ? Math.round((done * 100) / issues.length) : 0
  return (
    <div className="sprint-header">
      <div className="sprint-info" ref={ref}>
        <div className="sprint-title">
          <button onClick={() => setMenu(!menu)} aria-label="Sprint options" aria-expanded={menu}>
            <span>{sprint.name}</span>
            <ChevronDown />
          </button>
          <span className="active-pill">
            <i />
            Active
          </span>
        </div>
        <div className="sprint-meta">
          {' '}
          <div className="sprint-dates">
            <svg
              viewBox="0 0 20 20"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            >
              <rect x="2.5" y="4.2" width="15" height="13.3" rx="2.6" />
              <path d="M6 2.5V6m8-3.5V6M2.5 8.5h15" />
            </svg>
            {shortDate(sprint.start)} – {shortDate(sprint.end)}
            <i />
            {remaining < 0
              ? 'Ended'
              : remaining === 0
                ? 'Ends today'
                : remaining + (remaining === 1 ? ' day' : ' days') + ' left'}
          </div>
          <div className="progress-line" title={percent + '% complete'}>
            <div
              role="progressbar"
              aria-label="Sprint completion"
              aria-valuenow={percent}
              className="progress-track"
            >
              <span style={{ width: percent + '%' }} />
            </div>
            {done} of {issues.length} done
          </div>
        </div>{' '}
        {sprint.goal && (
          <div className="sprint-goal" title={sprint.goal}>
            {sprint.goal}
          </div>
        )}
        {menu && (
          <div className="menu left">
            {data.me.admin && (
              <>
                <button
                  onClick={() => {
                    setMenu(false)
                    open({ type: 'access' })
                  }}
                >
                  Project access
                </button>
                <button
                  onClick={() => {
                    setMenu(false)
                    open({ type: 'sprint' })
                  }}
                >
                  Edit sprint
                </button>
                <button
                  onClick={() => {
                    setMenu(false)
                    open({ type: 'finish' })
                  }}
                >
                  Complete sprint
                </button>
              </>
            )}
            <button
              onClick={() => {
                setMenu(false)
                open({ type: 'history' })
              }}
            >
              Sprint history
            </button>
            <button
              disabled={!data.me.admin}
              onClick={() => {
                setMenu(false)
                open({ type: 'editProject' })
              }}
            >
              Project settings
            </button>
          </div>
        )}
      </div>
      <div className="sprint-buttons">
        {page === 'Board' && <BoardMode />}
        <button
          className="button brief"
          aria-label="Sprint brief"
          onClick={() => open({ type: 'agent', prompt: 'Give me a sprint brief' })}
        >
          <Spark size={16} />
          <span>Sprint brief</span>
        </button>
        <button
          className="button more"
          disabled={!data.me.admin}
          aria-label="Edit sprint"
          title="Edit sprint"
          onClick={() => open({ type: 'sprint' })}
        >
          <Ellipsis size={18} />
        </button>
      </div>
    </div>
  )
}

export function Workspace({ children }: { children: React.ReactNode }) {
  const { data } = useApp()
  const [collapsed, setCollapsed] = useStored('collapsed', false)
  const [mobile, setMobile] = useState(false)
  const [favorites, setFavorites] = useStored<string[]>(
    'favorites-' + data.me.id,
    [],
    !data.security.hardened,
  )
  function toggle() {
    if (matchMedia('(max-width: 960px)').matches) setMobile(!mobile)
    else setCollapsed(!collapsed)
  }
  return (
    <div
      className={'app' + (collapsed ? ' collapsed' : '')}
      onClickCapture={(e) => {
        if (
          mobile &&
          (e.target as Element).closest(
            'aside button:not(.project-name):not(.profile button):not(.brand-row button)',
          )
        )
          setMobile(false)
      }}
    >
      {mobile && <button className="scrim" onClick={() => setMobile(false)} aria-label="Hide sidebar" />}
      <Sidebar toggle={toggle} mobile={mobile} favorites={favorites} />
      <main>
        <Header toggle={toggle} favorites={favorites} setFavorites={setFavorites} />
        {children}
      </main>
    </div>
  )
}
