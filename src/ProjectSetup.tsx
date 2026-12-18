import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  Plus,
  Boxes,
  Zap,
  Trash2,
  SlidersHorizontal,
  Check,
} from 'lucide-react'
import { config, kinds, priorities } from '../shared/model.ts'
import type { Configuration, Rule, CustomField } from '../shared/model.ts'
import { StatusMark, useApp } from './ui.tsx'

const tabs = [
  ['Workflow', Columns3],
  ['Fields', SlidersHorizontal],
  ['Components', Boxes],
  ['Automation', Zap],
] as const
const lines = (values: string) =>
  values
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
const replace = <T,>(array: T[], index: number, value: Partial<T>) =>
  array.map((item, n) => (n === index ? { ...item, ...value } : item))
const drop = <T,>(rows: T[], index: number) => rows.filter((_, n) => n !== index)
export function ProjectSetup() {
  const { project, data, busy, act, open } = useApp()
  const [tab, setTab] = useState<string>('Workflow')
  const [draft, setDraft] = useState<Configuration>()
  const [original, setOriginal] = useState('')
  const current = config(project)
  const settings = draft ?? current
  const { columns, fields, rules, components } = settings
  const patch = (value: Partial<Configuration>) => {
    if (!draft) setOriginal(JSON.stringify(current))
    setDraft({ ...settings, ...value })
  }
  const stale = draft && JSON.stringify(current) !== original
  const [component, setComponent] = useState('')
  const move = (index: number, by: number) => {
    const next = [...columns]
    next.splice(index + by, 0, ...next.splice(index, 1))
    patch({ columns: next })
  }
  const members = data.members.filter(
    (m) => m.admin || (project.access?.grants[m.id] ?? project.access?.defaultRole) !== 'none',
  )
  return (
    <div className="page pro">
      <div className="pro-head">
        <div>
          <h2>{project.name} settings</h2>
          <p>Configure the workflow and fields your team uses.</p>
        </div>
        <button className="button" onClick={() => open({ type: 'access', project: project.key })}>
          Project access
        </button>
        <button className="button" onClick={() => open({ type: 'editProject', project: project.key })}>
          Edit project
        </button>
      </div>
      <div className="pro-tabs">
        {tabs.map(([name, Icon]) => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
            <Icon size={16} />
            {name}
          </button>
        ))}
      </div>
      <div className="pro-box setup">
        {tab === 'Workflow' && (
          <>
            <h3>Default board mode</h3>
            <p>
              Choose what the team sees when opening Board. Switching modes never moves issues between
              sprints.
            </p>
            <div className="mode-choices">
              {(['Sprint', 'Kanban'] as const).map((mode) => (
                <button
                  key={mode}
                  aria-pressed={(settings.board ?? 'Sprint') === mode}
                  onClick={() => patch({ board: mode })}
                >
                  <b>{mode}</b>
                  <span>
                    {mode === 'Sprint'
                      ? 'Show the active sprint. Plan future work in Backlog.'
                      : 'Show the active sprint and backlog together. New issues start in the backlog.'}
                  </span>
                </button>
              ))}
            </div>
            <h3>Board columns</h3>
            <p>
              Move work from left to right. A WIP limit highlights overloaded stages. Use zero for no limit.
            </p>
            <div className="column-line column-label">
              <span />
              <b>Status</b>
              <b>WIP limit</b>
              <span />
            </div>
            {columns.map((c, index) => {
              const fixed = index === 0 || index === columns.length - 1
              return (
                <div className="column-line" key={index}>
                  <StatusMark status={c.name} />
                  <input
                    aria-label={'Status ' + (index + 1)}
                    maxLength={26}
                    value={c.name}
                    disabled={fixed}
                    onChange={(e) => patch({ columns: replace(columns, index, { name: e.target.value }) })}
                  />
                  <input
                    aria-label={'WIP limit for ' + c.name}
                    min={0}
                    max={999}
                    type="number"
                    value={c.limit || ''}
                    placeholder="0"
                    onChange={(e) =>
                      patch({ columns: replace(columns, index, { limit: Number(e.target.value) }) })
                    }
                  />
                  {!fixed && (
                    <div className="pro-tools">
                      <button
                        className="icon"
                        title="Move earlier"
                        disabled={index === 1}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        className="icon"
                        title="Move later"
                        disabled={index === columns.length - 2}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown />
                      </button>
                      <button
                        className="icon"
                        title={'Remove ' + c.name}
                        onClick={() => patch({ columns: drop(columns, index) })}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            <button
              className="link"
              disabled={columns.length >= 10}
              onClick={() =>
                patch({ columns: [...columns.slice(0, -1), { name: '', limit: 0 }, columns.at(-1)!] })
              }
            >
              <Plus size={15} />
              Add status
            </button>
            <div className="divider" />
            <h3>Transition rules</h3>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.sequential}
                onChange={(e) => patch({ sequential: e.target.checked })}
              />
              Start in To do and advance one stage at a time. Allow moves back.
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.checkDone}
                onChange={(e) => patch({ checkDone: e.target.checked })}
              />
              Require completed checklists, resolved blockers and finished children before Done.
            </label>
          </>
        )}
        {tab === 'Fields' && (
          <>
            <h3>Custom fields</h3>
            <p>
              Add structured information to every issue in this project. Required fields are checked on
              creation and when editing work.
            </p>
            {fields.map((f, index) => {
              const set = (changes: Partial<CustomField>) =>
                patch({ fields: replace(fields, index, changes) })
              return (
                <div className="pro-group" key={f.id}>
                  <label>
                    Field name
                    <input
                      value={f.name}
                      placeholder="Environment"
                      maxLength={60}
                      onChange={(e) => set({ name: e.target.value })}
                    />
                  </label>
                  <label>
                    Field type
                    <select
                      value={f.type}
                      onChange={(e) => set({ type: e.target.value as CustomField['type'] })}
                    >
                      {['Text', 'Number', 'Date', 'Select'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  {f.type === 'Select' && (
                    <label>
                      Choices, comma separated
                      <input
                        defaultValue={f.options.join(', ')}
                        onChange={(e) => set({ options: lines(e.target.value) })}
                        placeholder="Test, Staging, Production"
                      />
                    </label>
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={f.required}
                      onChange={(e) => set({ required: e.target.checked })}
                    />
                    Required
                  </label>
                  <button
                    className="icon"
                    title="Remove field"
                    onClick={() => patch({ fields: drop(fields, index) })}
                  >
                    <Trash2 />
                  </button>
                </div>
              )
            })}
            <button
              className="button"
              disabled={fields.length >= 30}
              onClick={() =>
                patch({
                  fields: [
                    ...fields,
                    { id: 'f-' + crypto.randomUUID(), name: '', type: 'Text', required: false, options: [] },
                  ],
                })
              }
            >
              <Plus />
              Add field
            </button>
          </>
        )}
        {tab === 'Components' && (
          <>
            <h3>Components</h3>
            <p>Organize issues by service, team or part of the product.</p>
            <form
              className="pro-tools"
              onSubmit={(e) => {
                e.preventDefault()
                if (component.trim()) {
                  patch({ components: [...components, component.trim()] })
                  setComponent('')
                }
              }}
            >
              <input
                placeholder="Component name"
                aria-label="Component name"
                value={component}
                onChange={(e) => setComponent(e.target.value)}
                maxLength={60}
              />
              <button className="button" disabled={components.length >= 100 || !component.trim()}>
                <Plus />
                Add component
              </button>
            </form>
            {components.map((name, i) => (
              <div className="pro-row" key={i}>
                <Boxes size={17} />
                <b>{name}</b>
                <span>
                  {data.issues.filter((row) => row.project === project.key && row.component === name).length}{' '}
                  issues
                </span>
                <button
                  className="icon"
                  title="Remove component"
                  onClick={() => patch({ components: drop(components, i) })}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </>
        )}
        {tab === 'Automation' && (
          <>
            <h3>Project rules</h3>
            <p>
              Rules run locally in order, once per event. Check History on the issue to see which rules ran.
            </p>
            {rules.map((r, index) => {
              const set = (changes: Partial<Rule>) => patch({ rules: replace(rules, index, changes) })
              return (
                <div className="rule-card" key={index}>
                  <div className="pro-tools">
                    <Zap size={17} />
                    <input
                      aria-label="Rule name"
                      value={r.name}
                      maxLength={60}
                      onChange={(e) => set({ name: e.target.value })}
                    />
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={(e) => set({ enabled: e.target.checked })}
                      />
                      Enabled
                    </label>
                    <button
                      className="icon"
                      title="Remove rule"
                      onClick={() => patch({ rules: drop(rules, index) })}
                    >
                      <Trash2 />
                    </button>
                  </div>
                  <div className="pro-group">
                    <label>
                      When
                      <select
                        value={r.event}
                        onChange={(e) => set({ event: e.target.value as Rule['event'] })}
                      >
                        <option value="Created">Issue created</option>
                        <option value="Transition">Status changes</option>
                      </select>
                    </label>
                    {r.event === 'Transition' && (
                      <label>
                        To status
                        <select value={r.to} onChange={(e) => set({ to: e.target.value })}>
                          <option value="">Any status</option>
                          {columns.map((c) => (
                            <option key={c.name}>{c.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      Issue type
                      <select value={r.kind} onChange={(e) => set({ kind: e.target.value as Rule['kind'] })}>
                        <option value="">All types</option>
                        {kinds.map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Then
                      <select
                        value={r.action}
                        onChange={(e) => set({ action: e.target.value as Rule['action'], value: '' })}
                      >
                        {['Add label', 'Set priority', 'Assign to', 'Due in days'].map((a) => (
                          <option key={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Value
                      {r.action === 'Set priority' || r.action === 'Assign to' ? (
                        <select value={r.value} onChange={(e) => set({ value: e.target.value })}>
                          <option value="">Choose…</option>
                          {r.action === 'Set priority'
                            ? priorities.map((p) => <option key={p}>{p}</option>)
                            : members.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                        </select>
                      ) : (
                        <input
                          type={r.action === 'Add label' ? 'text' : 'number'}
                          min="0"
                          max="365"
                          maxLength={24}
                          value={r.value}
                          onChange={(e) => set({ value: e.target.value })}
                        />
                      )}
                    </label>
                  </div>
                </div>
              )
            })}
            <button
              className="button"
              disabled={rules.length >= 30}
              onClick={() =>
                patch({
                  rules: [
                    ...rules,
                    {
                      name: 'New rule ' + (rules.length + 1),
                      enabled: true,
                      event: 'Created',
                      kind: '',
                      to: '',
                      action: 'Add label',
                      value: '',
                    },
                  ],
                })
              }
            >
              <Plus />
              Add rule
            </button>
          </>
        )}
      </div>
      {draft && (
        <div className="save-strip">
          <span>
            {stale ? 'Settings changed. Discard to load the latest version.' : 'Unsaved project changes'}
          </span>
          <button className="button" onClick={() => setDraft(undefined)}>
            Discard
          </button>
          <button
            disabled={!!stale || busy}
            className="button primary"
            onClick={async () => {
              if (
                await act(
                  { type: 'configure', project: project.key, config: settings },
                  'Project settings saved',
                )
              )
                setDraft(undefined)
            }}
          >
            <Check />
            Save changes
          </button>
        </div>
      )}
    </div>
  )
}
