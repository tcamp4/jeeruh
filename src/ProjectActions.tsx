import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Ellipsis, Pencil, Settings2, Users } from 'lucide-react'
import type { Project } from '../shared/model.ts'
import { ProjectMark, useApp } from './ui.tsx'

export function ProjectActions({
  project,
  sidebar,
  onNavigate,
}: {
  project: Project
  sidebar?: boolean
  onNavigate?: () => void
}) {
  const { open, navigate } = useApp()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  // The sidebar scrolls independently. Keep the popover in the top layer and within the viewport.
  useLayoutEffect(() => {
    if (!shown) return
    const button = trigger.current!
    const panel = menu.current!
    function place() {
      const rect = button.getBoundingClientRect()
      if (!rect.width || rect.bottom < 0 || rect.top > window.innerHeight) {
        panel.hidePopover()
        return
      }
      const x = sidebar ? rect.right - panel.offsetWidth : rect.left
      const y = rect.bottom + 5
      panel.style.left = Math.max(8, Math.min(x, window.innerWidth - panel.offsetWidth - 8)) + 'px'
      panel.style.top =
        Math.max(8, y + panel.offsetHeight > window.innerHeight - 8 ? rect.top - panel.offsetHeight - 5 : y) +
        'px'
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [shown])

  function choose(action: 'settings' | 'editProject' | 'access') {
    menu.current?.hidePopover()
    if (action === 'settings') {
      onNavigate?.()
      navigate(project.key, 'Project settings')
    } else open({ type: action, project: project.key })
  }
  return (
    <div className="project-actions">
      <button
        ref={trigger}
        className="icon project-trigger"
        title={'Project actions for ' + project.name}
        aria-label={sidebar ? 'Project actions for ' + project.name : 'Project actions'}
        popoverTarget={id}
        aria-expanded={shown}
      >
        <Ellipsis />
      </button>
      <div
        className="menu project-menu"
        role="group"
        aria-label={project.name + ' actions'}
        ref={menu}
        id={id}
        popover="auto"
        onToggle={(e) => setShown(e.newState === 'open')}
      >
        <div className="menu-label">
          <ProjectMark icon={project.icon} size={25} />
          <span>
            <b>{project.name}</b>
            <small>{project.key}</small>
          </span>
        </div>
        <div className="divider" />
        <button onClick={() => choose('settings')}>
          <Settings2 />
          Project settings
        </button>
        <button onClick={() => choose('editProject')}>
          <Pencil />
          Edit project
        </button>
        <button onClick={() => choose('access')}>
          <Users />
          Project access
        </button>
      </div>
    </div>
  )
}
