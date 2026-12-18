import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor, JSONContent } from '@tiptap/core'
import {
  AtSign,
  Bold,
  Braces,
  Check,
  Code,
  ExternalLink,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
  Unlink,
  X,
} from 'lucide-react'
import { editorExtensions, fromPlain, safeLink } from '../shared/rich.ts'
import type { Member } from '../shared/model.ts'
import { Avatar } from './ui.tsx'

type Props = {
  label: string
  initial?: JSONContent
  text: string
  disabled?: boolean
  compact?: boolean
  members?: Member[]
  onChange: (plain: string, doc: JSONContent) => void
  onSubmit?: () => void
}
export function RichEditor({
  label,
  text,
  initial,
  disabled = false,
  compact = false,
  members,
  onChange,
  onSubmit,
}: Props) {
  const [link, setLink] = useState<string | null>(null)
  const [mention, setMention] = useState<string | null>(null)
  const [error, setError] = useState('')
  const urlInput = useRef<HTMLInputElement>(null)
  const limit = compact ? 4000 : 12000
  const toggleLink = useCallback((ed: Editor) => {
    setError('')
    setLink(ed.getAttributes('link').href ?? '')
    requestAnimationFrame(() => urlInput.current?.select())
  }, [])
  const editor = useEditor({
    extensions: editorExtensions,
    editable: !disabled,
    injectCSS: false,
    content: initial ?? fromPlain(text),
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': label,
        'aria-multiline': 'true',
        'data-placeholder': compact ? 'Add a comment…' : 'Describe the issue, add steps or paste notes…',
      },
      handleClick: (view, _pos, event) => {
        const anchor = (event.target as Element).closest('a')
        if (!anchor || !view.editable) return false
        event.preventDefault()
        return false
      },
    },
    onUpdate: ({ editor: ed }) => {
      onChange(ed.getText({ blockSeparator: '\n' }), ed.getJSON())
      if (members) {
        const { $from } = ed.state.selection
        const before = $from.parent.textBetween(0, $from.parentOffset)
        setMention(before.match(/(?:^|\s)@([^@\s]{0,30})$/)?.[1] ?? null)
      }
    },
  })
  useEffect(() => {
    editor?.setEditable(!disabled, false)
  }, [editor, disabled])
  if (!editor) return null
  const command = () => editor.chain().focus()
  function btn(title: string, icon: ReactNode, action: () => void, active = false, inactive = false) {
    return (
      <button
        type="button"
        title={title}
        aria-label={title}
        aria-pressed={active}
        disabled={inactive}
        onMouseDown={(e) => e.preventDefault()}
        onClick={action}
      >
        {icon}
      </button>
    )
  }
  function applyLink() {
    if (!editor || link === null) return
    const url = link.trim()
    if (!safeLink(url)) {
      setError('Enter a full http:// or https:// URL.')
      return
    }
    const chain = command().extendMarkRange('link')
    if (editor.state.selection.empty && !editor.isActive('link'))
      chain
        .insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] })
        .command(({ tr }) => {
          tr.setStoredMarks([])
          return true
        })
        .run()
    else chain.setLink({ href: url }).run()
    setLink(null)
  }
  const suggestions = members
    ?.filter((m) => m.name.toLowerCase().startsWith((mention ?? '').toLowerCase()))
    .slice(0, 6)
  const table = editor.isActive('table')
  return (
    <div
      className={'rich-frame' + (compact ? ' compact' : '') + (disabled ? ' readonly' : '')}
      onKeyDown={(e) => {
        if (disabled) return
        if (e.key === 'Escape' && (link !== null || mention !== null)) {
          e.preventDefault()
          e.stopPropagation()
          setLink(null)
          setMention(null)
          editor.commands.focus()
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault()
          toggleLink(editor)
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && onSubmit) {
          e.preventDefault()
          e.stopPropagation()
          onSubmit()
        }
      }}
    >
      {!disabled && (
        <div className="format-bar" role="toolbar" aria-label={label + ' formatting'}>
          {!compact && (
            <>
              <select
                aria-label="Text style"
                value={editor.isActive('heading') ? editor.getAttributes('heading').level : 0}
                onChange={(e) =>
                  e.target.value === '0'
                    ? command().setParagraph().run()
                    : command()
                        .setHeading({ level: Number(e.target.value) as 1 | 2 | 3 })
                        .run()
                }
              >
                <option value="0">Normal</option>
                <option value="1">Heading 1</option>
                <option value="2">Heading 2</option>
                <option value="3">Heading 3</option>
              </select>
              <i />
            </>
          )}
          {btn('Bold', <Bold />, () => command().toggleBold().run(), editor.isActive('bold'))}
          {btn('Italic', <Italic />, () => command().toggleItalic().run(), editor.isActive('italic'))}
          {btn(
            'Underline',
            <Underline />,
            () => command().toggleUnderline().run(),
            editor.isActive('underline'),
          )}
          {btn(
            'Strikethrough',
            <Strikethrough />,
            () => command().toggleStrike().run(),
            editor.isActive('strike'),
          )}
          <i />
          {btn(
            'Bullet list',
            <List />,
            () => command().toggleBulletList().run(),
            editor.isActive('bulletList'),
          )}
          {btn(
            'Numbered list',
            <ListOrdered />,
            () => command().toggleOrderedList().run(),
            editor.isActive('orderedList'),
          )}
          {btn(
            'Task list',
            <ListChecks />,
            () => command().toggleTaskList().run(),
            editor.isActive('taskList'),
          )}
          <i />
          {btn('Insert link', <Link2 />, () => toggleLink(editor), editor.isActive('link'))}
          {btn('Quote', <Quote />, () => command().toggleBlockquote().run(), editor.isActive('blockquote'))}
          {btn('Inline code', <Code />, () => command().toggleCode().run(), editor.isActive('code'))}
          {btn(
            'Code block',
            <Braces />,
            () => command().toggleCodeBlock().run(),
            editor.isActive('codeBlock'),
          )}
          {!compact &&
            btn(
              'Insert table',
              <Table2 />,
              () => command().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
              table,
              table,
            )}
          {members &&
            btn(
              'Mention teammate',
              <AtSign />,
              () => {
                command().insertContent('@').run()
                setMention('')
              },
              mention !== null,
            )}
          <i />
          {btn('Undo', <Undo2 />, () => command().undo().run(), false, !editor.can().undo())}
          {btn('Redo', <Redo2 />, () => command().redo().run(), false, !editor.can().redo())}
        </div>
      )}
      {table && !disabled && (
        <div className="table-tools">
          <button type="button" onClick={() => command().addRowAfter().run()}>
            + Row
          </button>
          <button type="button" onClick={() => command().addColumnAfter().run()}>
            + Column
          </button>
          <button type="button" onClick={() => command().deleteRow().run()}>
            Remove row
          </button>
          <button type="button" onClick={() => command().deleteColumn().run()}>
            Remove column
          </button>
          <button className="error" type="button" onClick={() => command().deleteTable().run()}>
            Delete table
          </button>
        </div>
      )}
      {link !== null && !disabled && (
        <div className="link-tools">
          <input
            ref={urlInput}
            type="url"
            aria-label="Link URL"
            value={link}
            placeholder="https://…"
            maxLength={2048}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                applyLink()
              }
            }}
          />
          {btn('Apply link', <Check />, applyLink)}
          {safeLink(link) && (
            <a href={link} target="_blank" rel="noreferrer" aria-label="Open link">
              <ExternalLink size={15} />
            </a>
          )}
          {editor.isActive('link') &&
            btn('Remove link', <Unlink />, () => {
              command().extendMarkRange('link').unsetLink().run()
              setLink(null)
            })}
          {btn('Cancel link', <X />, () => {
            setLink(null)
            editor.commands.focus()
          })}
          {error && (
            <small className="error" role="alert">
              {error}
            </small>
          )}
        </div>
      )}
      <EditorContent editor={editor} className="prose" data-empty={editor.isEmpty} />
      {mention !== null && !disabled && !!suggestions?.length && (
        <div className="mention-options">
          {suggestions.map((m) => (
            <button
              key={m.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const end = editor.state.selection.from
                command()
                  .insertContentAt(
                    { from: Math.max(1, end - mention.length - 1), to: end },
                    { type: 'text', text: '@' + m.name + ' ' },
                  )
                  .run()
                setMention(null)
              }}
            >
              <Avatar person={m} size={20} />
              {m.name}
            </button>
          ))}
        </div>
      )}
      {text.length > limit * 0.9 && (
        <small className={text.length > limit ? 'error' : 'hint'}>
          {text.length} / {limit}
        </small>
      )}
    </div>
  )
}

function ReadNode({ node }: { node: JSONContent }): ReactNode {
  if (node.type === 'text') {
    let child: ReactNode = node.text
    for (const m of node.marks ?? []) {
      if (m.type === 'link' && safeLink(m.attrs?.href))
        child = (
          <a href={m.attrs.href} target="_blank" rel="noreferrer">
            {child}
          </a>
        )
      if (m.type === 'bold') child = <b>{child}</b>
      if (m.type === 'italic') child = <em>{child}</em>
      if (m.type === 'strike') child = <s>{child}</s>
      if (m.type === 'underline') child = <u>{child}</u>
      if (m.type === 'code') child = <code>{child}</code>
    }
    return child
  }
  const body = node.content?.map((n, i) => <ReadNode key={i} node={n} />)
  switch (node.type) {
    case 'paragraph':
      return <p>{body}</p>
    case 'heading':
      return <h3>{body}</h3>
    case 'hardBreak':
      return <br />
    case 'horizontalRule':
      return <hr />
    case 'blockquote':
      return <blockquote>{body}</blockquote>
    case 'bulletList':
      return <ul>{body}</ul>
    case 'orderedList':
      return <ol start={node.attrs?.start}>{body}</ol>
    case 'listItem':
      return <li>{body}</li>
    case 'taskList':
      return <ul data-type="taskList">{body}</ul>
    case 'taskItem':
      return (
        <li>
          <input type="checkbox" checked={node.attrs?.checked ?? false} disabled />
          {body}
        </li>
      )
    case 'codeBlock':
      return (
        <pre>
          <code>{body}</code>
        </pre>
      )
    case 'table':
      return (
        <table>
          <tbody>{body}</tbody>
        </table>
      )
    case 'tableRow':
      return <tr>{body}</tr>
    case 'tableHeader':
      return <th>{body}</th>
    case 'tableCell':
      return <td>{body}</td>
    default:
      return body
  }
}
export function RichRead({ doc }: { doc: JSONContent }) {
  return (
    <div className="prose">
      <ReadNode node={doc} />
    </div>
  )
}
