import { getSchema } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import { z } from 'zod'
import { editorExtensions, safeLink } from '../shared/rich.ts'

const schema = getSchema(editorExtensions)
// Build a new document, dropping pasted styles, event handlers, arbitrary DOM
// attributes and link targets. Never persist user-supplied HTML.
function canonical(input: unknown) {
  let count = 0
  function parse(raw: unknown, depth: number): JSONContent {
    if (!raw || typeof raw !== 'object' || depth > 14 || ++count > 2500) throw Error()
    const { type, text, attrs, marks, content } = raw as JSONContent
    if (typeof type !== 'string' || !Object.hasOwn(schema.nodes, type) || (type === 'doc') !== (depth === 0))
      throw Error()
    const out: JSONContent = { type }
    if (type === 'text') {
      if (typeof text !== 'string' || !text) throw Error()
      out.text = text
    }
    if (type === 'taskItem') out.attrs = { checked: attrs?.checked === true }
    if (type === 'heading') out.attrs = { level: [1, 2, 3].includes(attrs?.level) ? attrs!.level : 2 }
    if (type === 'orderedList' && Number.isInteger(attrs?.start) && attrs!.start > 0 && attrs!.start <= 99999)
      out.attrs = { start: attrs!.start }
    if (type === 'codeBlock' && typeof attrs?.language === 'string' && /^[\w-]{1,30}$/.test(attrs.language))
      out.attrs = { language: attrs.language }
    if (marks) {
      if (!Array.isArray(marks) || marks.length > 6) throw Error()
      out.marks = marks.map((mark) => {
        if (!mark || !Object.hasOwn(schema.marks, mark.type)) throw Error()
        if (mark.type !== 'link') return { type: mark.type }
        if (!safeLink(mark.attrs?.href)) throw Error()
        return { type: 'link', attrs: { href: mark.attrs!.href } }
      })
    }
    if (content) {
      if (!Array.isArray(content) || type === 'text') throw Error()
      out.content = content.map((el) => parse(el, depth + 1))
    }
    if (type === 'table') {
      const width = out.content?.[0]?.content?.length
      if (
        !width ||
        width > 15 ||
        out.content!.length > 80 ||
        out.content!.some((row) => row.content?.length !== width)
      )
        throw Error()
    }
    return out
  }
  const node = schema.nodeFromJSON(parse(input, 0))
  node.check()
  return { doc: node.toJSON() as JSONContent, text: node.textBetween(0, node.content.size, '\n', '\n') }
}

export function richDoc(limit: number) {
  return z.unknown().transform((raw, ctx) => {
    try {
      const { doc, text } = canonical(raw)
      if (text.length <= limit && JSON.stringify(doc).length <= 100000) return doc
    } catch {
      /* The client receives no document content in error messages. */
    }
    ctx.addIssue({ code: 'custom', message: 'Invalid or oversized rich text.' })
    return z.NEVER
  })
}
export function plainText(doc: JSONContent) {
  const node = schema.nodeFromJSON(doc)
  return node.textBetween(0, node.content.size, '\n', '\n')
}
