import { ArrowLeft, ArrowUpRight, RotateCcw } from 'lucide-react'
import { Modal, ModalTitle, request, useApp } from './ui.tsx'

export function DemoBar() {
  const { open, busy } = useApp()
  return (
    <nav className="demo-bar" aria-label="Live demo">
      <a href="/" aria-label="Back to site" title="Back to backlogbear.com">
        <ArrowLeft size={15} /> <span>Back to site</span>
      </a>
      <strong>Live demo</strong>
      <span>Changes stay in this tab. AI is disabled.</span>
      <button disabled={busy} onClick={() => open({ type: 'resetDemo' })} aria-label="Reset demo">
        <RotateCcw size={14} /> Reset
      </button>
      <a href="/#start">
        Self-host <ArrowUpRight size={15} />
      </a>
    </nav>
  )
}

export function ResetDemo() {
  const { open, notify } = useApp()
  async function reset() {
    try {
      await request('reset', {})
      history.replaceState(null, '', location.pathname)
      location.reload()
    } catch {
      notify('Unable to reset this tab. Open the demo in a new tab to start fresh.')
    }
  }
  return (
    <Modal label="Reset demo">
      <ModalTitle>Reset demo?</ModalTitle>
      <div className="pad stack">
        <p>This restores the sample projects and discards all the changes you made in this tab.</p>
        <div className="inline-actions">
          <button className="button" data-focus="" onClick={() => open(null)}>
            Cancel
          </button>
          <button className="button primary" onClick={() => void reset()}>
            Reset demo
          </button>
        </div>
      </div>
    </Modal>
  )
}
